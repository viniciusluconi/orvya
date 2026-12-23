<?php

namespace App\Modules\Rgps;

use App\Core\Context\Ctx;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\RateLimitService;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\DebtCalculationResult;
use App\Models\Document;
use App\Models\Matter;
use App\Models\RgpsCalculation;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Calculations\CalculationsService;
use App\Modules\Calculations\Dates;
use App\Modules\Tenants\PlanLimitsService;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Throwable;

/**
 * Cálculos previdenciários do escritório (RGPS Benefícios, RGPS Atrasados e valor da causa) feitos pela API da Fábrica
 * de Cálculos. O Orvya guarda a entrada, os vínculos (processo e pessoa), o resultado, os demonstrativos em PDF e o
 * permalink devolvidos pela Fábrica; o cálculo em si roda num job do Horizon (`rgps.calculate`) com novas tentativas,
 * e a falha fica registrada no próprio cálculo, sem interromper nada no escritório.
 */
class RgpsCalculationsService
{
    public const JOB = 'rgps.calculate';

    /** Campos que a Fábrica espera como objeto: um `{}` que chega como `[]` volta a ser objeto antes do envio. */
    private const OBJECT_KEYS = ['dadosSegurado', 'opcoesContagem', 'processo', 'descarteManual', 'dadosProcesso', 'opcoesCalculo', 'consectariosPrincipal', 'consectariosAcessorios', 'honorarios', 'honorariosContratuais', 'multa', 'dadosRmi', 'dadosReajuste', 'dadosDerivado', 'dadosOriginario'];

    /** Um cálculo parado na fila por mais que isto (fila perdida) pode ser enviado de novo. */
    private const STALE_QUEUE_MINUTES = 20;

    private const ATTEMPTS = 6;

    /** Espera antes da 2ª tentativa; dobra a cada nova tentativa. */
    private const BACKOFF_SECONDS = 10;

    /** Teto para o prazo pedido pela Fábrica quando a cota acaba (a cota é por minuto). */
    private const QUOTA_WAIT_MAX_SECONDS = 300;

    private const IN_QUEUE = ['QUEUED', 'RUNNING'];

    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private StorageService $storage,
        private JobsService $jobs,
        private RateLimitService $rate,
        private FabricaSettings $fabrica,
        private FabricaClient $client,
    ) {}

    // ------------------------------------------------------------------ acesso

    /** Cálculos no plano e a funcionalidade liberada para o escritório (features.rgpsCalculations). */
    public function assertAccess(): void
    {
        $features = $this->limits->limits()['features'];
        $calculations = is_array($features) ? ($features['calculations'] ?? null) : ($features->calculations ?? null);
        if ($calculations === false) {
            throw Errors::forbidden('Seu plano não inclui Cálculos.', 'FEATURE_DISABLED');
        }
        if (! FeatureAccess::enabled(RgpsCatalog::FEATURE, Ctx::tenantId())) {
            throw Errors::forbidden('Os cálculos previdenciários ainda não estão disponíveis para este escritório.', 'FEATURE_DISABLED');
        }
    }

    /** Situação da integração para as telas do escritório (sem detalhes da chave). */
    public function status(): array
    {
        $this->assertAccess();
        $active = $this->fabrica->active();

        return [
            'active' => $active,
            'tables' => true,
            'message' => $active ? null : 'A integração com a Fábrica de Cálculos está sem chave de API. Avise o administrador da plataforma.',
        ];
    }

    private function visible(): Closure
    {
        $member = Ctx::member();

        return static fn ($q) => $q->whereNull('matterId')->orWhereHas('matter', ActivityUtils::visibleMatterWhere($member));
    }

    private function canManage(?string $createdById): bool
    {
        return $createdById === Ctx::userId() || Ctx::member()->profile === 'COORDINATOR';
    }

    private function find(string $id, bool $edit = false): RgpsCalculation
    {
        $this->assertAccess();
        $row = RgpsCalculation::query()->where('id', $id)->where($this->visible())->with(['matter:id,title', 'contact:id,name'])->first();
        if ($row === null) {
            throw Errors::notFound('Cálculo não encontrado.');
        }
        if ($edit && ! $this->canManage($row->createdById)) {
            throw Errors::forbidden();
        }

        return $row;
    }

    // ------------------------------------------------------------------ leitura

    /** @param array<string, mixed> $q */
    public function list(array $q): array
    {
        $this->assertAccess();
        $where = RgpsCalculation::query()->where($this->visible());
        if (Js::truthy($q['q'] ?? null)) {
            $where->whereRaw(Db::textLike('description'), ['%'.Db::likeEscape($q['q']).'%']);
        }
        foreach (['kind', 'status', 'matterId', 'contactId'] as $field) {
            if (array_key_exists($field, $q) && $q[$field] !== null) {
                $where->where($field, $q[$field]);
            }
        }
        $total = (clone $where)->count();
        $rows = $where->orderByDesc('updatedAt')->orderBy('id')->offset($q['offset'])->limit($q['limit'])
            ->with(['matter:id,title', 'contact:id,name'])
            ->get(['id', 'kind', 'description', 'status', 'summaryLabel', 'summaryValue', 'createdById', 'matterId', 'contactId', 'updatedAt', 'computedAt']);

        return [
            'items' => $rows->map(fn (RgpsCalculation $r) => [
                'id' => $r->id,
                'kind' => $r->kind,
                'kindLabel' => RgpsCatalog::KIND_LABELS[$r->kind] ?? $r->kind,
                'description' => $r->description,
                'status' => $r->status,
                'summaryLabel' => $r->status === 'COMPUTED' ? $r->summaryLabel : null,
                'summaryValue' => $r->status === 'COMPUTED' ? self::cents($r->summaryValue) : null,
                'matter' => $r->matter ? ['id' => $r->matter->id, 'title' => $r->matter->title] : null,
                'contact' => $r->contact ? ['id' => $r->contact->id, 'name' => $r->contact->name] : null,
                'updatedAt' => Dates::iso($r->updatedAt),
                'computedAt' => $r->computedAt ? Dates::iso($r->computedAt) : null,
                'canManage' => $this->canManage($r->createdById),
            ])->values()->all(),
            'total' => $total,
            'offset' => $q['offset'],
            'limit' => $q['limit'],
        ];
    }

    /**
     * Meus cálculos: os de atualização judicial (DebtCalculation) e os previdenciários numa lista só, do mais recente
     * para o mais antigo, com a mesma visibilidade por processo das duas listas.
     *
     * @param  array<string, mixed>  $q
     */
    public function library(array $q): array
    {
        $this->assertAccess();
        $type = $q['type'] ?? null;
        $term = Js::truthy($q['q'] ?? null) ? '%'.Db::likeEscape((string) $q['q']).'%' : null;
        $filter = static function ($builder) use ($q, $term) {
            if ($term !== null) {
                $builder->whereRaw(Db::textLike('description'), [$term]);
            }
            foreach (['matterId', 'contactId'] as $field) {
                if (($q[$field] ?? null) !== null) {
                    $builder->where($field, $q[$field]);
                }
            }

            return $builder;
        };
        $parts = [];
        if ($type === null || $type === 'DEBT') {
            $parts[] = $filter(DebtCalculation::query()->where($this->visible()))
                ->selectRaw('id, \'DEBT\' as "type", description, status::text as status, "updatedAt", "matterId", "contactId", "createdById", null::text as "summaryLabel", null::numeric as "summaryValue"')
                ->toBase();
        }
        if ($type === null || in_array($type, RgpsCatalog::KINDS, true)) {
            $rgps = $filter(RgpsCalculation::query()->where($this->visible()));
            if ($type !== null) {
                $rgps->where('kind', $type);
            }
            $parts[] = $rgps->selectRaw('id, kind as "type", description, status, "updatedAt", "matterId", "contactId", "createdById", "summaryLabel", "summaryValue"')->toBase();
        }
        $union = array_shift($parts);
        foreach ($parts as $part) {
            $union->unionAll($part);
        }
        $base = RgpsCalculation::query()->toBase()->newQuery()->fromSub($union, 'u');
        $total = (clone $base)->count();
        $rows = $base->orderByDesc('updatedAt')->orderBy('id')->offset($q['offset'])->limit($q['limit'])->get();
        $matters = Matter::query()->whereIn('id', $rows->pluck('matterId')->filter()->unique()->values()->all())->pluck('title', 'id');
        $contacts = Contact::query()->whereIn('id', $rows->pluck('contactId')->filter()->unique()->values()->all())->pluck('name', 'id');
        $debtIds = $rows->where('type', 'DEBT')->pluck('id')->values()->all();
        $totals = $debtIds === [] ? collect() : DebtCalculationResult::query()->whereIn('calculationId', $debtIds)
            ->selectRaw('distinct on ("calculationId") "calculationId", "grandTotalDisplay"')
            ->orderBy('calculationId')->orderByDesc('computedAt')->orderByDesc('id')
            ->get()->keyBy('calculationId');

        return [
            'items' => $rows->map(function ($r) use ($matters, $contacts, $totals) {
                $debt = $r->type === 'DEBT';
                // O resultado guardado só vale para os dados atuais: rascunho, fila e falha não mostram o anterior.
                $current = $debt ? $r->status !== 'DRAFT' : $r->status === 'COMPUTED';
                $display = $debt && $current ? $totals->get($r->id)?->grandTotalDisplay : null;

                return [
                    'id' => $r->id,
                    'type' => $r->type,
                    'typeLabel' => $debt ? 'Atualização judicial' : (RgpsCatalog::KIND_LABELS[$r->type] ?? $r->type),
                    'description' => $r->description,
                    'status' => $r->status,
                    'summaryLabel' => $debt ? ($display !== null ? 'Total' : null) : ($current ? $r->summaryLabel : null),
                    'summaryValue' => $debt ? ($display !== null ? (string) $display : null) : ($current ? self::cents($r->summaryValue) : null),
                    'matter' => $r->matterId && $matters->has($r->matterId) ? ['id' => $r->matterId, 'title' => $matters->get($r->matterId)] : null,
                    'contact' => $r->contactId && $contacts->has($r->contactId) ? ['id' => $r->contactId, 'name' => $contacts->get($r->contactId)] : null,
                    'updatedAt' => Dates::iso(Carbon::parse($r->updatedAt)),
                    'canManage' => $this->canManage($r->createdById),
                ];
            })->values()->all(),
            'total' => $total,
            'offset' => $q['offset'],
            'limit' => $q['limit'],
        ];
    }

    public function get(string $id): array
    {
        return $this->view($this->find($id));
    }

    private function view(RgpsCalculation $r): array
    {
        // Fora de "Calculado", o resultado e os demonstrativos guardados são da entrada anterior.
        $current = $r->status === 'COMPUTED';
        // Na ordem do catálogo: o JSONB do Postgres não guarda a ordem das chaves.
        $stored = $current ? self::arrayOf($r->pdfs) : [];
        $pdfs = [];
        foreach (RgpsCatalog::PDF_PARTS as $part) {
            $pdf = $stored[$part] ?? null;
            if (is_array($pdf)) {
                $pdfs[] = ['part' => $part, 'label' => RgpsCatalog::PDF_LABELS[$part], 'name' => $pdf['name'] ?? "{$part}.pdf", 'pages' => $pdf['pages'] ?? null, 'size' => $pdf['size'] ?? null];
            }
        }

        return [
            'id' => $r->id,
            'kind' => $r->kind,
            'kindLabel' => RgpsCatalog::KIND_LABELS[$r->kind] ?? $r->kind,
            'description' => $r->description,
            'status' => $r->status,
            'input' => $r->input ?? new \stdClass,
            'options' => $r->options ?? new \stdClass,
            'result' => $current ? $r->result : null,
            'messages' => array_values((array) ($r->messages ?? [])),
            'error' => $r->errorMessage ? ['code' => $r->errorCode, 'message' => $r->errorMessage] : null,
            'permalinks' => $current ? ($r->permalinks ?? new \stdClass) : new \stdClass,
            'pdfs' => $pdfs,
            'summary' => $current && $r->summaryLabel ? ['label' => $r->summaryLabel, 'value' => self::cents($r->summaryValue)] : null,
            'matter' => $r->matter ? ['id' => $r->matter->id, 'title' => $r->matter->title] : null,
            'contact' => $r->contact ? ['id' => $r->contact->id, 'name' => $r->contact->name] : null,
            'canManage' => $this->canManage($r->createdById),
            'createdAt' => Dates::iso($r->createdAt),
            'updatedAt' => Dates::iso($r->updatedAt),
            'queuedAt' => $r->queuedAt ? Dates::iso($r->queuedAt) : null,
            // Pelo relógio do servidor: o do aparelho pode estar adiantado.
            'stalled' => in_array($r->status, self::IN_QUEUE, true) && ! self::waiting($r),
            'computedAt' => $r->computedAt ? Dates::iso($r->computedAt) : null,
        ];
    }

    // ------------------------------------------------------------------ escrita

    /**
     * Tipo, descrição, vínculos e opções; a entrada é guardada como veio (rascunho pode estar incompleto) e só é
     * conferida ao calcular. A pessoa que já é do cálculo (`$current`) vale mesmo na lixeira, onde ele próprio a mantém.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function columns(array $data, ?RgpsCalculation $current = null): array
    {
        $matterId = $data['matterId'] ?? null;
        $contactId = $data['contactId'] ?? null;
        if (Js::truthy($matterId) && Matter::query()->where('id', $matterId)->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->count() === 0) {
            throw Errors::field('matterId', 'Processo não encontrado.');
        }
        if (Js::truthy($contactId) && $contactId !== $current?->contactId && Contact::query()->where('id', $contactId)->whereNull('deletedAt')->count() === 0) {
            throw Errors::field('contactId', 'Pessoa não encontrada.');
        }
        $input = (array) $data['input'];
        if (RgpsInput::tooLarge($input)) {
            throw Errors::field('input', 'Os dados do cálculo passam do tamanho aceito (2 MB).');
        }

        return [
            'kind' => $data['kind'],
            'description' => trim((string) ($data['description'] ?? '')),
            'matterId' => Js::truthy($matterId) ? $matterId : null,
            'contactId' => Js::truthy($contactId) ? $contactId : null,
            'input' => $input === [] ? new \stdClass : $input,
            'options' => array_filter((array) ($data['options'] ?? []), static fn ($v) => $v !== null) ?: new \stdClass,
        ];
    }

    /** @param array<string, mixed> $data */
    public function create(array $data): array
    {
        $this->assertAccess();
        $columns = $this->columns($data);

        return Db::tx(function () use ($columns) {
            $row = RgpsCalculation::query()->create(['tenantId' => Ctx::tenantId(), 'createdById' => Ctx::userId(), 'status' => 'DRAFT'] + $columns);
            $this->audit->log(['action' => 'rgps.create', 'entity' => 'RgpsCalculation', 'entityId' => $row->id, 'after' => ['kind' => $row->kind]], 'pgsql');

            return ['id' => $row->id];
        });
    }

    /** @param array<string, mixed> $data */
    public function update(string $id, array $data): array
    {
        $row = $this->find($id, true);
        if (Js::truthy($data['expectedUpdatedAt'] ?? null) && $data['expectedUpdatedAt'] !== Dates::iso($row->updatedAt)) {
            throw Errors::conflict('CALCULATION_CHANGED', 'O cálculo foi alterado em outra sessão. Reabra antes de salvar.');
        }
        if ($data['kind'] !== $row->kind) {
            throw Errors::field('kind', 'O tipo do cálculo não pode ser trocado.');
        }
        $columns = $this->columns($data, $row);
        $stamp = $row->getRawOriginal('updatedAt');
        $data = ['input' => JsonValue::encode($columns['input']), 'options' => JsonValue::encode($columns['options'])];
        // Descrição e vínculos não vão para a Fábrica: mudar só eles mantém o resultado de um cálculo pronto.
        $sameData = $row->status === 'COMPUTED'
            && RgpsCalculation::query()->where('id', $id)->whereRaw('"input" = ?::jsonb and "options" = ?::jsonb', array_values($data))->exists();
        // Editar os dados devolve o cálculo a rascunho: o resultado e os demonstrativos anteriores deixam de valer, e um
        // job em andamento perde a vez (o `runToken` some).
        $updated = RgpsCalculation::query()->where('id', $id)->where('updatedAt', $stamp)->update([
            'description' => $columns['description'],
            'matterId' => $columns['matterId'],
            'contactId' => $columns['contactId'],
        ] + ($sameData ? [] : $data + ['status' => 'DRAFT', 'runToken' => null, 'errorCode' => null, 'errorMessage' => null]));
        if ($updated === 0) {
            throw Errors::conflict('CALCULATION_CHANGED', 'O cálculo foi alterado em outra sessão. Reabra antes de salvar.');
        }
        $this->audit->log(['action' => 'rgps.update', 'entity' => 'RgpsCalculation', 'entityId' => $id], 'pgsql');

        return ['id' => $id];
    }

    public function remove(string $id): array
    {
        $row = $this->find($id, true);
        $keys = self::pdfKeys($row->pdfs);
        RgpsCalculation::query()->where('id', $id)->delete();
        $this->audit->log(['action' => 'rgps.delete', 'entity' => 'RgpsCalculation', 'entityId' => $id, 'before' => ['kind' => $row->kind, 'description' => $row->description]], 'pgsql');
        $this->removeKeys($keys);

        return ['ok' => true];
    }

    public function duplicate(string $id): array
    {
        $row = $this->find($id);

        return Db::tx(function () use ($row) {
            $copy = RgpsCalculation::query()->create([
                'tenantId' => Ctx::tenantId(),
                'createdById' => Ctx::userId(),
                'kind' => $row->kind,
                'description' => CalculationsService::copyDescription($row->description !== '' ? $row->description : RgpsCatalog::KIND_LABELS[$row->kind]),
                'matterId' => $row->matterId,
                'contactId' => $row->contactId,
                'input' => $row->input ?? new \stdClass,
                'options' => $row->options ?? new \stdClass,
                'status' => 'DRAFT',
            ]);
            $this->audit->log(['action' => 'rgps.duplicate', 'entity' => 'RgpsCalculation', 'entityId' => $copy->id, 'after' => ['from' => $row->id]], 'pgsql');

            return ['id' => $copy->id];
        });
    }

    private static function staleSince(): Carbon
    {
        return Carbon::now()->subMinutes(self::STALE_QUEUE_MINUTES);
    }

    /** Na fila e ainda no prazo: o resultado pode chegar, e um novo envio é recusado. */
    private static function waiting(RgpsCalculation $row): bool
    {
        return in_array($row->status, self::IN_QUEUE, true) && $row->queuedAt && $row->queuedAt->gt(self::staleSince());
    }

    /**
     * Envia o cálculo à fila da Fábrica de Cálculos. A entrada é conferida antes (sem gastar a cota) e o job leva um
     * `runToken`: uma edição no meio do caminho descarta o resultado que chegar depois.
     */
    public function run(string $id): array
    {
        $row = $this->find($id, true);
        if (! $this->fabrica->active()) {
            throw Errors::rule('RGPS_INTEGRATION_OFF', 'A integração com a Fábrica de Cálculos não está ativa. Avise o administrador da plataforma.');
        }
        $stale = self::staleSince();
        if (self::waiting($row)) {
            throw Errors::conflict('RGPS_RUNNING', 'Este cálculo já está sendo feito pela Fábrica de Cálculos. Aguarde o resultado.');
        }
        RgpsInput::assert($row->kind, self::arrayOf($row->input));
        $this->rate->hit('rgps:run:'.Ctx::tenantId(), 60, 600);
        $token = Crypto::token(12);
        $now = Carbon::now();
        $updated = RgpsCalculation::query()->where('id', $id)
            ->where(static fn ($q) => $q->whereNotIn('status', self::IN_QUEUE)->orWhereNull('queuedAt')->orWhere('queuedAt', '<', Dates::dbTimestamp($stale)))
            ->update(['status' => 'QUEUED', 'runToken' => $token, 'queuedAt' => Dates::dbTimestamp($now), 'errorCode' => null, 'errorMessage' => null]);
        if ($updated === 0) {
            throw Errors::conflict('RGPS_RUNNING', 'Este cálculo já está sendo feito pela Fábrica de Cálculos. Aguarde o resultado.');
        }
        try {
            $this->enqueueRun($id, $token);
        } catch (Throwable $e) {
            RgpsCalculation::query()->where('id', $id)->where('runToken', $token)->update(['status' => 'FAILED', 'runToken' => null, 'errorCode' => 'QUEUE', 'errorMessage' => 'Não foi possível enviar o cálculo à fila. Tente novamente em instantes.']);
            throw $e;
        }
        $this->audit->log(['action' => 'rgps.run', 'entity' => 'RgpsCalculation', 'entityId' => $id, 'after' => ['kind' => $row->kind]], 'pgsql');

        return $this->get($id);
    }

    private function enqueueRun(string $id, string $token, int $attempts = self::ATTEMPTS, int $delaySeconds = 0): void
    {
        $this->jobs->enqueue(self::JOB, ['id' => $id, 'run' => $token], [
            'jobId' => "rgps-{$id}-{$token}".($attempts === self::ATTEMPTS ? '' : "-{$attempts}"),
            'attempts' => $attempts,
            'backoff' => ['type' => 'exponential', 'delay' => self::BACKOFF_SECONDS * 1000],
            'delay' => $delaySeconds * 1000,
            'removeOnComplete' => ['age' => 3600],
        ]);
    }

    // ------------------------------------------------------------------ demonstrativos

    /** @return array{bytes: string, name: string} */
    public function pdf(string $id, string $part): array
    {
        $row = $this->find($id);
        if ($row->status !== 'COMPUTED') {
            throw Errors::conflict('CALCULATION_DRAFT', 'Calcule antes de gerar o PDF.');
        }
        $pdf = self::arrayOf($row->pdfs)[$part] ?? null;
        if (! is_array($pdf) || empty($pdf['key'])) {
            throw Errors::notFound('Este demonstrativo não foi gerado para o cálculo.');
        }

        return ['bytes' => $this->storage->getBuffer((string) $pdf['key']), 'name' => (string) ($pdf['name'] ?? "{$part}.pdf")];
    }

    /** Copia o demonstrativo para Documentos, com os vínculos do cálculo. @return array{documentId: string} */
    public function savePdf(string $id, string $part): array
    {
        $row = $this->find($id);
        $features = $this->limits->limits()['features'];
        if ((is_array($features) ? ($features['documents'] ?? null) : ($features->documents ?? null)) === false) {
            throw Errors::forbidden('Seu plano não inclui Documentos.', 'FEATURE_DISABLED');
        }
        $file = $this->pdf($id, $part);
        $size = strlen($file['bytes']);
        $tenantId = Ctx::tenantId();
        $key = $this->storage->key($tenantId, 'documents', $file['name']);
        $this->storage->put($key, $file['bytes'], 'application/pdf');
        try {
            $userId = Ctx::userId();
            $title = ($row->description !== '' ? $row->description : RgpsCatalog::KIND_LABELS[$row->kind]).' - '.RgpsCatalog::PDF_LABELS[$part];
            $document = Db::adminTx(function () use ($tenantId, $size, $row, $key, $file, $userId, $title, $part) {
                $this->limits->addStorage($size, $tenantId);
                $doc = Document::admin()->create([
                    'tenantId' => $tenantId,
                    'kind' => 'FILE',
                    'description' => mb_substr($title, 0, 400),
                    'storageKey' => $key,
                    'fileName' => $file['name'],
                    'mimeType' => 'application/pdf',
                    'sizeBytes' => $size,
                    'matterId' => $row->matterId,
                    'contactId' => $row->contactId,
                    'responsibleId' => $userId,
                    'createdById' => $userId,
                    'shareWithClient' => false,
                ]);
                $this->audit->log(['action' => 'rgps.savePdf', 'entity' => 'Document', 'entityId' => $doc->id, 'after' => ['calculationId' => $row->id, 'part' => $part]]);

                return $doc;
            });

            return ['documentId' => $document->id];
        } catch (Throwable $error) {
            if (Document::admin()->where('tenantId', $tenantId)->where('storageKey', $key)->first(['id']) === null) {
                $this->removeKeys([$key]);
            }
            throw $error;
        }
    }

    // ------------------------------------------------------------------ job

    /**
     * Job `rgps.calculate`: chama a Fábrica, guarda o resultado e os demonstrativos. Falha passageira (cota, fora do
     * ar) volta para a fila com espera crescente, ou no prazo que a Fábrica pedir; na última tentativa, ou com os dados
     * recusados, o cálculo fica como "Falhou" com a explicação, e o job termina sem erro.
     *
     * @param  array<string, mixed>  $data
     */
    public function process(array $data, JobHandle $job): array
    {
        $id = (string) ($data['id'] ?? '');
        $token = (string) ($data['run'] ?? '');
        $row = RgpsCalculation::query()->where('id', $id)->first();
        if ($row === null || $token === '' || $row->runToken !== $token || ! in_array($row->status, self::IN_QUEUE, true)) {
            return ['skipped' => true];
        }
        RgpsCalculation::query()->where('id', $id)->where('runToken', $token)->update(['status' => 'RUNNING']);
        try {
            if (! FeatureAccess::enabled('calculations', $row->tenantId) || ! FeatureAccess::enabled(RgpsCatalog::FEATURE, $row->tenantId)) {
                throw new FabricaException('O plano do escritório não inclui os cálculos previdenciários.', 'auth');
            }
            $out = $this->execute($row);
            $pdfs = $this->storePdfs($row, $out['pdfs']);
        } catch (FabricaException $e) {
            $last = $job->attemptsMade + 1 >= $job->maxAttempts;
            if ($e->retryable() && ! $last) {
                RgpsCalculation::query()->where('id', $id)->where('runToken', $token)->update([
                    'status' => 'QUEUED',
                    'errorMessage' => $e->kind === 'quota' ? 'Cota de cálculos da Fábrica atingida neste minuto: nova tentativa em instantes.' : 'A Fábrica de Cálculos não respondeu: nova tentativa em instantes.',
                ]);
                if ($e->retryAfter !== null && $e->retryAfter > self::BACKOFF_SECONDS * 2 ** $job->attemptsMade) {
                    // A espera do job é fixa: as tentativas que restam seguem num job com o prazo da Fábrica.
                    $this->enqueueRun($id, $token, $job->maxAttempts - $job->attemptsMade - 1, min($e->retryAfter, self::QUOTA_WAIT_MAX_SECONDS));

                    return ['requeued' => true];
                }
                throw $e;
            }
            Cache::forget(self::tempoKey($id, $token));
            RgpsCalculation::query()->where('id', $id)->where('runToken', $token)->update([
                'status' => 'FAILED',
                'runToken' => null,
                'errorCode' => $e->errorCode ?? strtoupper($e->kind),
                'errorMessage' => mb_strimwidth($e->describe(), 0, 4000, '…'),
                'messages' => JsonValue::encode($e->messages),
            ]);

            return ['failed' => $e->kind];
        }
        $updated = RgpsCalculation::query()->where('id', $id)->where('runToken', $token)->update([
            'status' => 'COMPUTED',
            'runToken' => null,
            'result' => JsonValue::encode($out['result']),
            'messages' => JsonValue::encode(array_values(array_unique($out['messages']))),
            'permalinks' => JsonValue::encode($out['permalinks'] ?: new \stdClass),
            'pdfs' => JsonValue::encode($pdfs ?: new \stdClass),
            'summaryLabel' => $out['summaryLabel'],
            'summaryValue' => $out['summaryValue'],
            'errorCode' => null,
            'errorMessage' => null,
            'computedAt' => Dates::dbTimestamp(Carbon::now()),
        ]);
        Cache::forget(self::tempoKey($id, $token));
        if ($updated === 0) {
            // Editado durante o cálculo: o resultado não vale para a entrada atual.
            $this->removeKeys(self::pdfKeys($pdfs));

            return ['skipped' => true];
        }
        $this->removeKeys(array_diff(self::pdfKeys($row->pdfs), self::pdfKeys($pdfs)));

        return ['computed' => true];
    }

    private static function tempoKey(string $id, string $token): string
    {
        return "rgps:tempo:$id:$token";
    }

    /**
     * Chamadas à Fábrica conforme o tipo.
     *
     * @return array{result: array<string, mixed>, messages: list<string>, permalinks: array<string, string>, pdfs: array<string, mixed>, summaryLabel: ?string, summaryValue: ?string}
     */
    private function execute(RgpsCalculation $row): array
    {
        $input = self::arrayOf($row->input);
        $options = self::arrayOf($row->options);
        $query = ['demonstrativo' => true, 'permalink' => true];

        if ($row->kind === 'BENEFICIOS') {
            $groups = ! empty($options['porGrupos']);
            $tempo = fn () => $this->client->post($groups ? '/rgps/api/v1/calculos-tempo/por-grupos' : '/rgps/api/v1/calculos-tempo', self::payload($input, RgpsCatalog::TEMPO_KEYS), $query);
            // A RMI vem em outra chamada: se ela falhar, a nova tentativa aproveita o tempo já obtido, sem gastar cota de novo.
            $tempo = empty($options['calcularRmi']) ? $tempo() : Cache::remember(self::tempoKey($row->id, (string) $row->runToken), 3600, $tempo);
            $out = [
                'result' => ['tempo' => $tempo['result'] ?? null, 'porGrupos' => $groups, 'rmi' => null, 'rmiErro' => null],
                'messages' => self::strings($tempo['messages'] ?? []),
                'permalinks' => array_filter(['tempo' => self::url($tempo['permalink'] ?? null)]),
                'pdfs' => array_filter(['tempo' => $tempo['demonstrativoPdf'] ?? null]),
                'summaryLabel' => null,
                'summaryValue' => null,
            ];
            if (! empty($options['calcularRmi'])) {
                try {
                    $rmi = $this->client->post('/rgps/api/v1/calculos-rmi', self::payload($input, RgpsCatalog::RMI_KEYS), $query);
                    $out['result']['rmi'] = $rmi['result'] ?? null;
                    $out['messages'] = [...$out['messages'], ...self::strings($rmi['messages'] ?? [])];
                    $out['permalinks'] += array_filter(['rmi' => self::url($rmi['permalink'] ?? null)]);
                    $out['pdfs'] += array_filter(['rmi' => $rmi['demonstrativoPdf'] ?? null]);
                } catch (FabricaException $e) {
                    if ($e->retryable() || $e->kind === 'auth') {
                        throw $e;
                    }
                    // O tempo saiu; a RMI recusada fica explicada junto ao resultado.
                    $out['result']['rmiErro'] = mb_strimwidth($e->describe(), 0, 2000, '…');
                }
            }
            $best = null;
            foreach ((array) ($out['result']['rmi'] ?? []) as $block) {
                if (is_array($block) && is_numeric($block['maiorRmi'] ?? null)) {
                    $best = max($best ?? 0.0, (float) $block['maiorRmi']);
                }
            }
            if ($best !== null) {
                $out['summaryLabel'] = 'Maior RMI';
                $out['summaryValue'] = number_format($best, 2, '.', '');
            } else {
                $met = self::countMet($out['result']['tempo'], $groups);
                $out['summaryLabel'] = $met === 0 ? 'Nenhum benefício com requisitos cumpridos' : ($met === 1 ? '1 benefício com requisitos cumpridos' : "{$met} benefícios com requisitos cumpridos");
            }

            return $out;
        }

        if ($row->kind === 'ATRASADOS') {
            $r = $this->client->post('/rgps/api/v1/calculos-atrasados', self::payload($input, RgpsCatalog::ATRASADOS_KEYS, true), $query);
            $total = $r['result']['totalDevido']['total'] ?? null;

            return [
                'result' => is_array($r['result'] ?? null) ? $r['result'] : [],
                'messages' => self::strings($r['messages'] ?? []),
                'permalinks' => array_filter(['atrasados' => self::url($r['permalink'] ?? null)]),
                'pdfs' => array_filter(['atrasados' => $r['demonstrativoPdf'] ?? null, 'alcada' => $r['demonstrativoAlcadaPdf'] ?? null]),
                'summaryLabel' => is_numeric($total) ? 'Total devido' : null,
                'summaryValue' => is_numeric($total) ? number_format((float) $total, 2, '.', '') : null,
            ];
        }

        $payload = self::payload($input, RgpsCatalog::VALOR_CAUSA_KEYS, true);
        if (isset($payload['dadosProcesso']) && is_array($payload['dadosProcesso'])) {
            unset($payload['dadosProcesso']['citacao']);
        }
        $r = $this->client->post('/rgps/api/v1/calculos-atrasados/valor-causa', $payload);
        $result = is_array($r['result'] ?? null) ? $r['result'] : [];
        $value = $result['valor'] ?? null;
        $label = match ($result['situacao'] ?? null) {
            'acima' => 'Valor da causa acima do limite do JEF',
            'igual' => 'Valor da causa igual ao limite do JEF',
            'abaixo' => 'Valor da causa dentro do limite do JEF',
            default => 'Valor da causa não apurado',
        };

        return [
            'result' => $result,
            'messages' => self::strings($r['messages'] ?? []),
            'permalinks' => [],
            'pdfs' => [],
            'summaryLabel' => $label,
            'summaryValue' => is_numeric($value) ? number_format((float) $value, 2, '.', '') : null,
        ];
    }

    /** Benefícios com requisitos cumpridos no resultado do tempo (um grupo ou todos). */
    private static function countMet(mixed $tempo, bool $groups): int
    {
        $count = static fn ($r) => is_array($r) ? count((array) ($r['beneficios']['cumpridos'] ?? [])) : 0;
        if (! $groups) {
            return $count($tempo);
        }

        return array_sum(array_map(static fn ($g) => is_array($g) ? $count($g['resultado'] ?? null) : 0, is_array($tempo) ? $tempo : []));
    }

    /**
     * Demonstrativos em base64 para o armazenamento; o que não for PDF é descartado.
     *
     * @param  array<string, mixed>  $pdfs
     * @return array<string, array{key: string, name: string, pages: ?int, size: int}>
     */
    private function storePdfs(RgpsCalculation $row, array $pdfs): array
    {
        $out = [];
        try {
            foreach ($pdfs as $part => $pdf) {
                if (! is_array($pdf) || ! is_string($pdf['conteudoBase64'] ?? null)) {
                    continue;
                }
                $bytes = base64_decode($pdf['conteudoBase64'], true);
                if ($bytes === false || ! str_starts_with($bytes, '%PDF') || strlen($bytes) > 60 * 1024 * 1024) {
                    continue;
                }
                $name = self::fileName((string) ($pdf['nomeArquivo'] ?? ''), $row, (string) $part);
                $key = $this->storage->key($row->tenantId, 'rgps', $name);
                $this->storage->put($key, $bytes, 'application/pdf');
                $out[$part] = ['key' => $key, 'name' => $name, 'pages' => is_numeric($pdf['paginas'] ?? null) ? (int) $pdf['paginas'] : null, 'size' => strlen($bytes)];
            }
        } catch (Throwable $e) {
            $this->removeKeys(self::pdfKeys($out));
            throw new FabricaException('Não foi possível guardar os demonstrativos do cálculo.', 'unavailable');
        }

        return $out;
    }

    private static function fileName(string $suggested, RgpsCalculation $row, string $part): string
    {
        $base = $suggested !== '' ? preg_replace('/\.pdf$/i', '', $suggested) : (($row->description !== '' ? $row->description : RgpsCatalog::KIND_LABELS[$row->kind]).' - '.$part);
        $base = trim((string) preg_replace('/[^\pL\pN ._-]+/u', ' ', (string) $base));
        $base = mb_substr((string) preg_replace('/\s+/', ' ', $base), 0, 120);

        return ($base !== '' ? $base : 'demonstrativo-'.$part).'.pdf';
    }

    /** @return list<string> */
    private static function pdfKeys(mixed $pdfs): array
    {
        return array_values(array_filter(array_map(static fn ($p) => is_array($p) ? ($p['key'] ?? null) : null, self::arrayOf($pdfs))));
    }

    /** @param iterable<string> $keys */
    private function removeKeys(iterable $keys): void
    {
        foreach ($keys as $key) {
            try {
                $this->storage->remove($key);
            } catch (Throwable) {
            }
        }
    }

    // ------------------------------------------------------------------ entrada para a Fábrica

    /**
     * Só os campos que a rota aceita, sem nulos nem textos vazios (os contratos recusam campo extra e tipo errado).
     *
     * @param  array<string, mixed>  $input
     * @param  list<string>  $keys
     * @return array<string, mixed>
     */
    public static function payload(array $input, array $keys, bool $arrears = false): array
    {
        $payload = self::clean(array_intersect_key($input, array_flip($keys)));
        if ($arrears) {
            foreach (RgpsCatalog::ATRASADOS_LISTS as $list) {
                if (! isset($payload[$list]) || ! is_array($payload[$list])) {
                    $payload[$list] = [];
                }
            }
        }

        return $payload;
    }

    private static function clean(mixed $value, ?string $key = null): mixed
    {
        if (! is_array($value)) {
            return is_string($value) ? trim($value) : $value;
        }
        if (array_is_list($value) && ! ($value === [] && in_array($key, self::OBJECT_KEYS, true))) {
            return array_map(static fn ($v) => self::clean($v), $value);
        }
        $out = [];
        foreach ($value as $k => $v) {
            if ($v === null || (is_string($v) && trim($v) === '')) {
                continue;
            }
            $out[$k] = self::clean($v, (string) $k);
        }

        return $out === [] && in_array($key, self::OBJECT_KEYS, true) ? new \stdClass : $out;
    }

    /** Valor do resumo com duas casas ("54000.50"): o cast do modelo devolve o decimal sem os zeros à direita. */
    private static function cents(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        $text = (string) $value;
        if (! preg_match('/^(-?\d+)(?:\.(\d+))?$/', $text, $m)) {
            return $text;
        }

        return $m[1].'.'.str_pad(substr($m[2] ?? '', 0, 2), 2, '0');
    }

    /** @return array<string, mixed> */
    private static function arrayOf(mixed $value): array
    {
        return is_array($value) ? $value : [];
    }

    /** @return list<string> */
    private static function strings(mixed $value): array
    {
        return array_values(array_filter(array_map(static fn ($m) => is_scalar($m) ? trim((string) $m) : '', (array) $value), static fn ($m) => $m !== ''));
    }

    private static function url(mixed $value): ?string
    {
        return is_string($value) && preg_match('#^https://#i', $value) ? mb_substr($value, 0, 2000) : null;
    }
}
