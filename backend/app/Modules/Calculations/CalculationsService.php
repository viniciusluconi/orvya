<?php

namespace App\Modules\Calculations;

use App\Core\Context\Ctx;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Services\RateLimitService;
use App\Core\Services\StorageService;
use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Shared\Calc\Engine\Types;
use App\Core\Shared\Calc\Engine\Validate;
use App\Core\Shared\Calc\Engine\ValidationFailed;
use App\Core\Shared\Calc\Presentation\Format;
use App\Core\Shared\Calc\Presentation\Messages;
use App\Core\Shared\Calc\Presentation\Sheet;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\DebtCalculationItem;
use App\Models\DebtCalculationResult;
use App\Models\Document;
use App\Models\Matter;
use App\Models\MonetaryIndex;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Tenants\PlanLimitsService;
use Closure;
use Illuminate\Support\Carbon;
use Throwable;

/** Cálculos salvos, simulação e PDF (calculations.service.ts). */
class CalculationsService
{
    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private StorageService $storage,
        private RateLimitService $rate,
        private EngineClient $engine,
    ) {}

    /** @return array<int|string, mixed> */
    private static function include(): array
    {
        return ['items' => static fn ($q) => $q->orderBy('seq'), 'matter:id,title', 'contact:id,name'];
    }

    /** @param array<string, mixed> $i @return array<string, mixed> */
    private static function columns(array $i): array
    {
        return [
            'description' => $i['description'],
            'updateDate' => $i['updateDate'],
            'indexCode' => $i['index'],
            'deflate' => $i['deflate'],
            'interestRule' => $i['interest'],
            'penalty' => $i['penalty'],
            'attorneyFee' => $i['attorneyFee'],
            'article523' => $i['article523'],
            'freeFieldDescription' => $i['freeField']['description'] ?? null,
            'freeFieldValue' => $i['freeField']['value'] ?? null,
        ];
    }

    /** Colunas para `update` pelo query builder, que não aplica casts. @param array<string, mixed> $i @return array<string, mixed> */
    private static function rawColumns(array $i): array
    {
        $c = self::columns($i);
        $c['deflate'] = $c['deflate'] ? 'true' : 'false';
        foreach (['interestRule', 'penalty', 'attorneyFee'] as $json) {
            $c[$json] = JsonValue::encode($c[$json]);
        }

        return $c;
    }

    /** @param array<string, mixed> $i @return list<array<string, mixed>> */
    private static function items(array $i): array
    {
        return array_map(static fn (array $it) => [
            'tenantId' => Ctx::tenantId(),
            'seq' => $it['seq'],
            'date' => $it['date'],
            'value' => $it['value'],
            'interestFrom' => $it['interestFrom'],
            'description' => $it['description'],
            'kind' => $it['kind'],
        ], $i['items']);
    }

    /** @return array<string, mixed> */
    private static function inputOf(DebtCalculation $r): array
    {
        return Validate::validateInput([
            'description' => $r->description,
            'updateDate' => Dates::dbDateToKey($r->updateDate),
            'index' => $r->indexCode,
            'deflate' => $r->deflate,
            'interest' => $r->interestRule,
            'penalty' => $r->penalty,
            'attorneyFee' => $r->attorneyFee,
            'article523' => $r->article523,
            'freeField' => $r->freeFieldValue === null ? null : ['description' => $r->freeFieldDescription ?? '', 'value' => Dec::of($r->freeFieldValue)->toFixed(2)],
            'items' => $r->items->map(static fn (DebtCalculationItem $i) => [
                'seq' => $i->seq,
                'date' => $i->date ? Dates::dbDateToKey($i->date) : null,
                'value' => $i->value === null ? null : Dec::of($i->value)->toFixed(2),
                'interestFrom' => $i->interestFrom ? Dates::dbDateToKey($i->interestFrom) : null,
                'description' => $i->description,
                'kind' => $i->kind,
            ])->all(),
        ]);
    }

    /** Só o que entra na conta e na memória, com os valores nas duas casas em que voltam do banco. @param array<string, mixed> $input @return array<string, mixed> */
    private static function accountData(array $input): array
    {
        $amount = static fn (?array $v) => $v === null || $v['value'] === null ? $v : array_replace($v, ['value' => Dec::of($v['value'])->toFixed(2)]);

        return array_replace($input, ['description' => '', 'freeField' => $amount($input['freeField']), 'items' => array_map($amount, $input['items'])]);
    }

    public function assertFeature(): void
    {
        if (self::featureOff($this->limits->limits()['features'], 'calculations')) {
            throw Errors::forbidden('Seu plano não inclui Cálculos.', 'FEATURE_DISABLED');
        }
    }

    private static function featureOff(mixed $features, string $key): bool
    {
        return (is_array($features) ? ($features[$key] ?? null) : ($features->{$key} ?? null)) === false;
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

    private function find(string $id, bool $edit = false): DebtCalculation
    {
        $this->assertFeature();
        $row = DebtCalculation::query()->where('id', $id)->where($this->visible())->with(self::include())->first();
        if ($row === null) {
            throw Errors::notFound('Cálculo não encontrado.');
        }
        if ($edit && ! $this->canManage($row->createdById)) {
            throw Errors::forbidden();
        }

        return $row;
    }

    /** @return array{items: list<array<string, mixed>>} */
    public function indices(): array
    {
        $this->assertFeature();
        $rows = MonetaryIndex::admin()->get()->keyBy('code');

        return ['items' => array_map(static function (string $code) use ($rows) {
            $r = $rows->get($code);

            $coveredThrough = $r?->coveredThrough ? Dates::dbDateToKey($r->coveredThrough) : null;
            // Índice sem fonte e sem valores: indisponível, em vez de "carregando" para sempre.
            $unavailable = $coveredThrough === null ? (Sync::UNAVAILABLE_MESSAGE[$code] ?? null) : null;

            return [
                'code' => $code,
                'label' => Messages::INDEX_LABELS[$code],
                'firstDate' => $r?->firstDate ? Dates::dbDateToKey($r->firstDate) : null,
                'coveredThrough' => $coveredThrough,
                'available' => $unavailable === null,
                'unavailableReason' => $unavailable,
            ];
        }, Types::INDEX_CODES)];
    }

    /** @return array<string, mixed> */
    public function compute(mixed $body): array
    {
        $this->assertFeature();
        $response = Db::adminTx(static function () use ($body) {
            Db::admin()->statement('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');

            return Compute::compute($body, static fn (string $sql, array $params = []) => Db::admin()->select($sql, $params));
        });
        if ($response['status'] === 422) {
            throw Errors::rule('CALCULATION_INVALID', 'Confira os dados do cálculo.', ['errors' => $response['body']['errors']]);
        }

        return $response['body'];
    }

    /**
     * `$current` é o registro editado ou copiado: a pessoa que já é dele vale mesmo na lixeira, onde o próprio cálculo a mantém.
     *
     * @return array{input: array<string, mixed>, matterId: ?string, contactId: ?string}
     */
    private function envelope(mixed $body, ?DebtCalculation $current = null): array
    {
        $parsed = Schemas::calculationEnvelope()->safeParse($body ?? []);
        if (! $parsed['success']) {
            throw Errors::rule('CALCULATION_INVALID', 'Informe a entrada e os vínculos do cálculo.');
        }
        try {
            $input = Validate::validateInput($parsed['data']['input'] ?? null);
        } catch (ValidationFailed $e) {
            throw Errors::rule('CALCULATION_INVALID', 'Confira os dados do cálculo.', ['errors' => array_map(Compute::toApiError(...), $e->errors)]);
        }
        $matterId = $parsed['data']['matterId'] ?? null;
        $contactId = $parsed['data']['contactId'] ?? null;
        if (Js::truthy($matterId) && Matter::query()->where('id', $matterId)->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->count() === 0) {
            throw Errors::field('matterId', 'Processo não encontrado.');
        }
        if (Js::truthy($contactId) && $contactId !== $current?->contactId && Contact::query()->where('id', $contactId)->whereNull('deletedAt')->count() === 0) {
            throw Errors::field('contactId', 'Pessoa não encontrada.');
        }

        return ['input' => $input, 'matterId' => $matterId, 'contactId' => $contactId];
    }

    /** @param array<string, mixed> $q @return array<string, mixed> */
    public function list(array $q): array
    {
        $this->assertFeature();
        $where = DebtCalculation::query()->where($this->visible());
        if (Js::truthy($q['q'] ?? null)) {
            $where->whereRaw(Db::textLike('description'), ['%'.Db::likeEscape($q['q']).'%']);
        }
        foreach (['status', 'matterId', 'contactId'] as $field) {
            if (array_key_exists($field, $q)) {
                $where->where($field, $q[$field]);
            }
        }
        $total = (clone $where)->count();
        $rows = $where->orderByDesc('updatedAt')->orderBy('id')->offset($q['offset'])->limit($q['limit'])
            ->with(['matter:id,title', 'contact:id,name'])
            ->get(['id', 'description', 'updateDate', 'status', 'createdById', 'updatedAt', 'matterId', 'contactId']);
        $latest = DebtCalculationResult::query()->whereIn('calculationId', $rows->pluck('id')->all())
            ->selectRaw('distinct on ("calculationId") "calculationId", "grandTotalDisplay"')
            ->orderBy('calculationId')->orderByDesc('computedAt')->orderByDesc('id')
            ->get()->keyBy('calculationId');

        return [
            'items' => $rows->map(function (DebtCalculation $r) use ($latest) {
                // Rascunho: o último resultado é de dados que já mudaram, como no detalhe.
                $display = $r->status === 'DRAFT' ? null : $latest->get($r->id)?->grandTotalDisplay;
                $item = $r->toArray();
                unset($item['matterId'], $item['contactId']);

                return $item + [
                    'results' => $display === null ? [] : [['grandTotalDisplay' => $display]],
                    'grandTotalDisplay' => $display,
                    'canManage' => $this->canManage($r->createdById),
                ];
            })->values()->all(),
            'total' => $total,
            'offset' => $q['offset'],
            'limit' => $q['limit'],
        ];
    }

    /** @return array{id: string} */
    public function create(mixed $body, ?DebtCalculation $source = null): array
    {
        $this->assertFeature();
        $envelope = $this->envelope($body, $source);
        $input = $envelope['input'];

        return Db::tx(function () use ($envelope, $input) {
            $row = DebtCalculation::query()->create([
                'tenantId' => Ctx::tenantId(),
                'createdById' => Ctx::userId(),
                'matterId' => $envelope['matterId'],
                'contactId' => $envelope['contactId'],
            ] + self::columns($input));
            DebtCalculationItem::insertRows(array_map(static fn (array $item) => $item + ['calculationId' => $row->id], self::items($input)));
            $this->audit->log(['action' => 'calculation.create', 'entity' => 'DebtCalculation', 'entityId' => $row->id], 'pgsql');

            return ['id' => $row->id];
        });
    }

    /** Último resultado, com a descrição atual: ela não entra na conta e pode mudar sem recalcular. @return array<string, mixed>|null */
    private function result(DebtCalculation $row): ?array
    {
        $r = DebtCalculationResult::query()->where('calculationId', $row->id)->orderByDesc('computedAt')->orderByDesc('id')->first();

        return $r === null ? null : [
            'input' => ['description' => $row->description] + $r->inputSnapshot,
            'result' => $r->resultJson,
            'computedAt' => Dates::iso($r->computedAt),
            'indexVersions' => $r->indexVersions,
        ];
    }

    /** @return array<string, mixed> */
    public function get(string $id): array
    {
        $r = $this->find($id);

        return [
            'id' => $id,
            'status' => $r->status,
            'updatedAt' => Dates::iso($r->updatedAt),
            'input' => self::inputOf($r),
            'matter' => $r->matter,
            'contact' => $r->contact,
            'canManage' => $this->canManage($r->createdById),
            'lastResult' => $r->status === 'DRAFT' ? null : $this->result($r),
        ];
    }

    /** @return array{id: string} */
    public function update(string $id, mixed $body): array
    {
        $r = $this->find($id, true);
        $version = Controller::validated(Schemas::calculationEnvelope(), $body ?? [])['expectedUpdatedAt'] ?? null;
        if (Js::truthy($version) && $version !== Dates::iso($r->updatedAt)) {
            throw Errors::conflict('CALCULATION_CHANGED', 'O cálculo foi alterado em outra sessão. Reabra antes de salvar.');
        }
        $envelope = $this->envelope($body, $r);
        $input = $envelope['input'];
        $stamp = $r->getRawOriginal('updatedAt');
        // Mudar só a descrição ou os vínculos não mexe na conta: o resultado (e a situação) continua valendo.
        $status = self::accountData(self::inputOf($r)) === self::accountData($input) ? [] : ['status' => 'DRAFT'];

        return Db::tx(function () use ($id, $envelope, $input, $stamp, $status) {
            $updated = DebtCalculation::query()->where('id', $id)->where('updatedAt', $stamp)->update(self::rawColumns($input) + [
                'matterId' => $envelope['matterId'],
                'contactId' => $envelope['contactId'],
            ] + $status);
            if ($updated === 0) {
                throw Errors::conflict('CALCULATION_CHANGED', 'O cálculo foi alterado. Reabra e tente novamente.');
            }
            DebtCalculationItem::query()->where('calculationId', $id)->delete();
            DebtCalculationItem::insertRows(array_map(static fn (array $item) => $item + ['calculationId' => $id], self::items($input)));
            $this->audit->log(['action' => 'calculation.update', 'entity' => 'DebtCalculation', 'entityId' => $id], 'pgsql');

            return ['id' => $id];
        });
    }

    /** @return array{ok: true} */
    public function remove(string $id): array
    {
        $this->find($id, true);
        Db::tx(function () use ($id) {
            DebtCalculation::query()->where('id', $id)->delete();
            $this->audit->log(['action' => 'calculation.delete', 'entity' => 'DebtCalculation', 'entityId' => $id], 'pgsql');
        });

        return ['ok' => true];
    }

    /** Descrição da cópia dentro do limite de 400, que conta como o JavaScript: um emoji ocupa duas posições. */
    public static function copyDescription(string $description): string
    {
        while (Js::length($description.' (cópia)') > 400) {
            $description = mb_substr($description, 0, -1);
        }

        return $description.' (cópia)';
    }

    /** @return array{id: string} */
    public function duplicate(string $id): array
    {
        $row = $this->find($id);
        $input = self::inputOf($row);
        $input['description'] = self::copyDescription($input['description']);

        return $this->create(['input' => $input, 'matterId' => $row->matterId, 'contactId' => $row->contactId], $row);
    }

    /** @return array<string, mixed> */
    public function run(string $id): array
    {
        $row = $this->find($id, true);
        $response = $this->compute(self::inputOf($row));
        $versions = (array) $response['indexVersions'];
        $stamp = $row->getRawOriginal('updatedAt');
        $saved = Db::adminTx(function () use ($id, $response, $versions, $stamp) {
            $current = Db::admin()->select('SELECT code, "seriesVersion" FROM "MonetaryIndex" WHERE code = ANY(?::text[]) ORDER BY code FOR SHARE', [Db::arrayParam(array_keys($versions))]);
            $revised = false;
            foreach ($current as $i) {
                $revised = $revised || (int) ($versions[$i->code] ?? -1) !== (int) $i->seriesVersion;
            }

            return Db::tx(function () use ($id, $response, $revised, $stamp) {
                $updated = DebtCalculation::query()->where('id', $id)->where('updatedAt', $stamp)->update(['status' => $revised ? 'STALE' : 'COMPUTED']);
                if ($updated === 0) {
                    throw Errors::conflict('CALCULATION_CHANGED', 'O cálculo foi alterado durante o processamento. Calcule novamente.');
                }
                $result = DebtCalculationResult::query()->create([
                    'tenantId' => Ctx::tenantId(),
                    'calculationId' => $id,
                    'computedAt' => Carbon::parse($response['computedAt'])->utc(),
                    'engineVersion' => $response['result']['engineVersion'],
                    'inputSnapshot' => $response['input'],
                    'resultJson' => $response['result'],
                    'indexVersions' => $response['indexVersions'],
                    'grandTotal' => $response['result']['summary']['grandTotal'],
                    'grandTotalDisplay' => $response['result']['summary']['grandTotalDisplay'],
                ]);
                $this->audit->log(['action' => 'calculation.run', 'entity' => 'DebtCalculation', 'entityId' => $id, 'after' => ['resultId' => $result->id]], 'pgsql');

                return $result;
            });
        });

        return $response + ['resultId' => $saved->id];
    }

    /** @return array{bytes: string, name: string} */
    public function pdf(?string $id, mixed $body = null): array
    {
        $this->assertFeature();
        $saved = Js::truthy($id);
        // O cálculo salvo só é impresso, e a lista baixa a seleção inteira de uma vez; a simulação refaz o cálculo.
        $this->rate->hit(($saved ? 'calculations:pdf-saved:' : 'calculations:pdf:').Ctx::userId(), $saved ? 120 : 10, 60);
        if ($saved) {
            $row = $this->find($id);
            $response = $row->status === 'DRAFT' ? null : $this->result($row);
            if ($response === null) {
                throw Errors::conflict('CALCULATION_DRAFT', 'Calcule antes de gerar o PDF.');
            }
        } else {
            $response = $this->compute($body);
        }
        $bytes = $this->engine->binary('/v1/calculations/pdf', [
            'sheet' => Sheet::buildSheet($response['input'], $response['result'], $response['computedAt']),
            'user' => Ctx::get()->userName ?? 'Usuário',
        ]);
        $description = Js::truthy($response['input']['description']) ? $response['input']['description'] : 'Cálculo';
        // Data no formato brasileiro, com hífens: a barra não vale em nome de arquivo (ex.: "Cálculo - 01-10-2026.pdf").
        $date = str_replace('/', '-', Format::formatDate(substr((string) $response['input']['updateDate'], 0, 10)));
        $name = mb_substr(preg_replace('/[^\p{L}\p{N} _-]/u', '', $description), 0, 120).' - '.$date.'.pdf';

        return ['bytes' => $bytes, 'name' => $name];
    }

    /** @return array{documentId: string} */
    public function savePdf(string $id): array
    {
        $row = $this->find($id);
        $file = $this->pdf($id);
        if (self::featureOff($this->limits->limits()['features'], 'documents')) {
            throw Errors::forbidden('Seu plano não inclui Documentos.', 'FEATURE_DISABLED');
        }
        $size = strlen($file['bytes']);
        $tenantId = Ctx::tenantId();
        $key = $this->storage->key($tenantId, 'documents', $file['name']);
        $this->storage->put($key, $file['bytes'], 'application/pdf');
        try {
            $userId = Ctx::userId();
            // Documento e espaço usado pelo escritório são confirmados juntos; o armazenamento não tem limite.
            $document = Db::adminTx(function () use ($tenantId, $size, $row, $key, $file, $userId, $id) {
                $this->limits->addStorage($size, $tenantId);
                $doc = Document::admin()->create([
                    'tenantId' => $tenantId,
                    'kind' => 'FILE',
                    'description' => (Js::truthy($row->description) ? $row->description : 'Cálculo de débitos').' - '.Format::formatDate(Dates::dbDateToKey($row->updateDate)),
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
                $this->audit->log(['action' => 'calculation.savePdf', 'entity' => 'Document', 'entityId' => $doc->id, 'after' => ['calculationId' => $id]]);

                return $doc;
            });

            return ['documentId' => $document->id];
        } catch (Throwable $error) {
            // Só remove um órfão confirmado: uma resposta de commit perdida não pode apagar um PDF válido.
            $live = Document::admin()->where('tenantId', $tenantId)->where('storageKey', $key)->first(['id']);
            if ($live === null) {
                try {
                    $this->storage->remove($key);
                } catch (Throwable) {
                }
            }
            throw $error;
        }
    }
}
