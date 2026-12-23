<?php

namespace App\Modules\Trash;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Pagination;
use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\AuditLog;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\ContactMessage;
use App\Models\DebtCalculation;
use App\Models\Demand;
use App\Models\Document;
use App\Models\Expense;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\OdsignEnvelope;
use App\Models\ProviderCharge;
use App\Models\Publication;
use App\Models\RecordFollower;
use App\Models\RgpsCalculation;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Matters\MatterAccess;
use App\Modules\Matters\MatterRows;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Lixeira de 30 dias de contatos, processos, atendimentos e documentos. Excluir é exclusão lógica (`deletedAt`); a lixeira mostra o
 * que a pessoa pode excluir e restaura. O processo volta com partes, andamentos, instâncias e demandas, e reata os
 * prazos, audiências, tarefas, atendimentos, documentos e honorários que a exclusão soltou. A rotina diária apaga de
 * vez o que passou de 30 dias. Documentos entraram em 23/12/2026: vão e voltam sozinhos, e na saída o arquivo também é
 * apagado do armazenamento.
 */
class TrashService
{
    public const TYPES = ['CONTACT', 'MATTER', 'CONSULTATION', 'DOCUMENT'];

    public const DAYS = 30;

    /**
     * Desde quando a rotina apaga de vez os documentos excluídos. O acumulado de antes, de quando não havia lixeira de
     * documentos, só sai pelo comando `orvya:expurgar-documentos-excluidos`.
     */
    public const DOCUMENTS_SINCE = '2026-12-23T00:00:00Z';

    /** Prefixo das ações auditadas de cada tipo. */
    private const ACTION = ['CONTACT' => 'contact', 'MATTER' => 'matter', 'CONSULTATION' => 'consultation', 'DOCUMENT' => 'document'];

    private const ENTITY = ['CONTACT' => 'Contact', 'MATTER' => 'Matter', 'CONSULTATION' => 'Consultation', 'DOCUMENT' => 'Document'];

    /** Lote de leitura da rotina. */
    private const BATCH = 500;

    /** Itens por tipo na lista sem paginação. */
    private const SHOWN = 200;

    public function __construct(private AuditService $audit, private StorageService $storage, private PlanLimitsService $limits, private MatterAccess $matters) {}

    private static function since(): Carbon
    {
        return Carbon::now()->subDays(self::DAYS);
    }

    /**
     * Registros na lixeira (até 30 dias) de um tipo que a pessoa vê e pode excluir (é quem restaura): quem não coordena,
     * só os que criou; processo e atendimento, só os que via antes da exclusão.
     */
    private function deleted(string $type): Builder
    {
        if ($type === 'DOCUMENT') {
            return self::deletedDocuments();
        }
        $model = match ($type) {
            'CONTACT' => Contact::class,
            'MATTER' => Matter::class,
            default => Consultation::class,
        };
        $member = Ctx::member();

        return $model::query()->whereNotNull('deletedAt')->where('deletedAt', '>=', self::since())
            ->when($member->profile !== 'COORDINATOR', static fn ($q) => $q->where('createdById', $member->userId))
            ->when($type === 'MATTER', fn ($q) => $q->where($this->matters->visibilityWhere($member)))
            ->when($type === 'CONSULTATION', static fn ($q) => $q->where(ActivityUtils::visibleConsultationWhere($member)));
    }

    /** Documentos: quem podia excluir (criou, responde por ele ou edita os dos outros) é quem restaura. */
    private static function deletedDocuments(): Builder
    {
        $member = Ctx::member();

        return Document::query()->whereNotNull('deletedAt')->where('deletedAt', '>=', self::since())
            ->where(ActivityUtils::visibleDocumentWhere($member))
            ->when(! Permissions::can($member, 'records.editOthers'), static fn ($q) => $q
                ->where(static fn ($w) => $w->where('createdById', $member->userId)->orWhere('responsibleId', $member->userId)));
    }

    /**
     * Sem `limit`, os mais recentes em lista (clientes antigos); com ele, página `{ items, nextCursor, total }`.
     *
     * @return array<mixed>
     */
    public function list(string $type, ?int $limit = null, ?string $cursor = null): array
    {
        $offset = $limit ? Pagination::decodeCursor($cursor) : 0;
        $total = $limit ? $this->deleted($type)->count() : null;
        $rows = $this->deleted($type)->orderByDesc('deletedAt')->orderBy('id')->offset($offset)->limit($limit ? $limit + 1 : self::SHOWN)->get();
        $by = AuditLog::query()->where('entity', self::ENTITY[$type])->where('action', self::ACTION[$type].'.delete')
            ->whereIn('entityId', $rows->pluck('id')->all())->orderBy('createdAt')->pluck('actorId', 'entityId')->all();
        $names = $by !== [] ? User::admin()->whereIn('id', array_values(array_unique(array_filter($by))))->pluck('name', 'id')->all() : [];

        $items = $rows->map(static fn (Model $row) => [
            'id' => $row->getKey(),
            'type' => $type,
            'title' => (string) match ($type) {
                'CONTACT' => $row->name,
                'MATTER' => $row->title,
                'DOCUMENT' => $row->description,
                default => $row->subject,
            },
            'subtitle' => match ($type) {
                'MATTER' => $row->cnjNumber,
                'DOCUMENT' => $row->fileName ?? $row->url,
                default => null,
            },
            'deletedAt' => $row->deletedAt->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'),
            // Documento de antes do marco não sai pela rotina: sem data para prometer.
            'purgeAt' => $type === 'DOCUMENT' && $row->deletedAt->lt(Carbon::parse(self::DOCUMENTS_SINCE)) ? null
                : $row->deletedAt->copy()->addDays(self::DAYS)->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'deletedByName' => isset($by[$row->getKey()]) ? ($names[$by[$row->getKey()]] ?? null) : null,
        ])->all();

        return $limit ? Pagination::toPage($items, $offset, $limit, $total) : $items;
    }

    public function restore(string $type, string $id): array
    {
        $row = $this->deleted($type)->where('id', $id)->first();
        if (! $row) {
            throw Errors::notFound('Registro não encontrado na lixeira.');
        }
        $deletedAt = $row->deletedAt;
        $out = ['id' => $id, 'type' => $type];
        Db::tx(function () use ($type, $id, $deletedAt, &$out) {
            if ($type === 'MATTER') {
                $out += $this->restoreMatter($id, $deletedAt);

                return;
            }
            $model = ['CONTACT' => Contact::class, 'DOCUMENT' => Document::class][$type] ?? Consultation::class;
            if (! $model::query()->where('id', $id)->whereNotNull('deletedAt')->update(['deletedAt' => null])) {
                throw Errors::notFound('Registro não encontrado na lixeira.');
            }
        });
        // O espaço do arquivo saiu da conta na exclusão e volta com ele.
        if ($type === 'DOCUMENT' && (int) $row->sizeBytes !== 0) {
            $this->limits->addStorage((int) $row->sizeBytes);
        }
        $this->audit->log(['action' => self::ACTION[$type].'.restore', 'entity' => self::ENTITY[$type], 'entityId' => $id, 'reason' => 'Restaurado da lixeira']);

        return $out;
    }

    /** Volta o processo e reata o que a exclusão soltou (a lista vem da auditoria da exclusão). */
    private function restoreMatter(string $id, Carbon $deletedAt): array
    {
        MatterRows::updateMatter($id, ['deletedAt' => null, 'version' => MatterRows::bumpVersion()]);
        // Prazos, audiências, honorários e despesas foram para a lixeira no mesmo instante do processo.
        $activities = Activity::query()->where('matterId', $id)->where('deletedAt', $deletedAt)->update(['deletedAt' => null]);
        Honorary::query()->where('matterId', $id)->where('deletedAt', $deletedAt)->update(['deletedAt' => null]);
        Expense::query()->where('matterId', $id)->where('deletedAt', $deletedAt)->update(['deletedAt' => null]);
        $log = AuditLog::query()->where('entity', 'Matter')->where('entityId', $id)->where('action', 'matter.delete')->orderByDesc('createdAt')->first();
        $after = is_array($log?->after) ? $log->after : [];
        $before = is_array($log?->before) ? $log->before : [];
        $unlinked = is_array($after['unlinked'] ?? null) ? $after['unlinked'] : [];
        // Documento assinado do envelope deste processo, guardado enquanto ele estava na lixeira: nasceu solto.
        $signed = Document::query()->where('createdAt', '>=', $deletedAt)->whereIn('id', OdsignEnvelope::query()->where('matterId', $id)->whereNotNull('signedDocumentId')->select('signedDocumentId'))->pluck('id')->all();
        // Só reata o que continua solto (ninguém o ligou a outro processo enquanto este estava na lixeira). A origem de um
        // processo excluído antes deste já estava no item quando ele era deste: não impede, e continua guardada.
        $relink = static fn (string $model, array $ids) => $ids === [] ? 0
            : $model::query()->whereIn('id', $ids)->whereNull('matterId')->where(static fn ($q) => $q->whereNull('restrictedMatterId')->orWhere('restrictedMatterId', $id))
                ->update(['matterId' => $id, 'restrictedMatterId' => null])
            + $model::query()->whereIn('id', $ids)->whereNull('matterId')
                ->whereHas('restrictedMatter', static fn ($r) => $r->whereNull('deletedAt')->orWhere('deletedAt', '<', $deletedAt))
                ->update(['matterId' => $id]);
        $relinked = $relink(Activity::class, (array) ($unlinked['activities'] ?? []))
            + $relink(Consultation::class, (array) ($unlinked['consultations'] ?? []))
            + $relink(Document::class, [...(array) ($unlinked['documents'] ?? []), ...$signed]);
        // Apensos: o pai e os filhos voltam só se não fecharem um ciclo com o que mudou enquanto o processo estava na
        // lixeira (ex.: o antigo pai apensado a um antigo filho), como confere `MatterAttachments::attach()`.
        $parent = $before['parentMatterId'] ?? null;
        if (is_string($parent) && Matter::query()->where('id', $parent)->whereNull('deletedAt')->exists() && ! self::inAncestry($id, $parent)) {
            Matter::query()->where('id', $id)->update(['parentMatterId' => $parent]);
        }
        $children = Matter::query()->whereIn('id', (array) ($unlinked['children'] ?? []))->whereNull('parentMatterId')->whereNull('deletedAt')->pluck('id')->all();
        foreach ($children as $child) {
            if (! self::inAncestry($child, $id)) {
                Matter::query()->where('id', $child)->whereNull('parentMatterId')->update(['parentMatterId' => $id]);
                $this->audit->log(['action' => 'matter.attach', 'entity' => 'Matter', 'entityId' => $child, 'before' => ['parentMatterId' => null], 'after' => ['parentMatterId' => $id]], 'pgsql');
            }
        }

        // O vínculo com o tribunal não volta sozinho: liberou a vaga do plano; a pessoa vincula de novo na ficha.
        return ['restoredActivities' => $activities, 'relinked' => $relinked, 'wasMonitored' => (bool) ($before['wasMonitored'] ?? false)];
    }

    /** `$candidate` é `$start` ou um dos processos acima dele na cadeia de apensos? */
    private static function inAncestry(string $candidate, ?string $start): bool
    {
        $seen = [];
        for ($current = $start; $current !== null && ! isset($seen[$current]); $current = Matter::query()->where('id', $current)->value('parentMatterId')) {
            if ($current === $candidate) {
                return true;
            }
            $seen[$current] = true;
        }

        return false;
    }

    /**
     * Apaga de vez o que está na lixeira há mais de 30 dias. O processo leva partes, andamentos, instâncias, demandas e
     * buscas; o registro em si sai quando nada mais aponta para ele (senão fica oculto, sem os dados).
     *
     * @return array{purged: int, kept: int}
     */
    public function purge(Carbon $now, ?string $onlyTenant = null): array
    {
        $limit = $now->copy()->subDays(self::DAYS);
        $since = Carbon::parse(self::DOCUMENTS_SINCE);
        // Antes dos contatos: o contato fica enquanto houver documento dele.
        $purged = $limit->gt($since) ? $this->purgeDocuments(self::expiredDocuments($since, $limit, $onlyTenant)) : 0;
        $kept = 0;
        foreach (['MATTER' => Matter::class, 'CONSULTATION' => Consultation::class, 'CONTACT' => Contact::class] as $type => $model) {
            // Em lotes, pelo id: um registro que fica (ainda referenciado) não trava a fila dos seguintes.
            $cursor = '';
            do {
                $rows = $model::admin()->whereNotNull('deletedAt')->where('deletedAt', '<', $limit)->where('id', '>', $cursor)
                    ->when($onlyTenant, static fn ($q) => $q->where('tenantId', $onlyTenant))->orderBy('id')->limit(self::BATCH)->get(['id', 'tenantId']);
                foreach ($rows as $row) {
                    $cursor = $row->id;
                    if ($type === 'MATTER') {
                        // Cálculos salvos no processo saem de vez com ele? Não: são trabalho de alguém e, soltos
                        // (`matterId` nulo), ficariam visíveis a todo o escritório. O processo fica, oculto e com os dados.
                        if (DebtCalculation::admin()->where('matterId', $row->id)->exists() || RgpsCalculation::admin()->where('matterId', $row->id)->exists()) {
                            $kept++;

                            continue;
                        }
                        $this->purgeMatterData($row->id);
                    }
                    $gone = false;
                    try {
                        $gone = Db::adminTx(static function () use ($type, $model, $row) {
                            if ($type === 'MATTER' && self::matterKeptBy($row->id)) {
                                return false;
                            }
                            if ($type === 'CONSULTATION' && ! self::releaseConsultation($row->id)) {
                                return false;
                            }
                            if ($type === 'MATTER' && self::secrecyKeptBy($row->tenantId, $row->id)) {
                                return false;
                            }
                            if ($type === 'CONTACT' && (self::contactInConsultations($row->tenantId, $row->id) || self::contactKeptBy($row->tenantId, $row->id))) {
                                return false;
                            }

                            return $model::admin()->where('id', $row->id)->delete() > 0;
                        });
                    } catch (Throwable) {
                        // Ainda referenciado (lançamento, parte de processo encerrado): fica oculto, sem os dados.
                    }
                    $gone ? $purged++ : $kept++;
                    if (! $gone && $type === 'MATTER') {
                        $this->stripMatter($row->id);
                    }
                }
            } while ($rows->count() === self::BATCH);
        }
        if ($purged || $kept) {
            $this->audit->log(['action' => 'trash.purge', 'after' => ['purged' => $purged, 'kept' => $kept, 'before' => $limit->toIso8601String()], 'tenantId' => $onlyTenant]);
        }

        return ['purged' => $purged, 'kept' => $kept];
    }

    /**
     * Mensagem ao cliente ou envelope de assinatura de processo restrito: o banco apagaria só o vínculo (fica nulo), e
     * eles passariam a aparecer para todo o escritório. O processo fica, oculto e sem os dados, só para a restrição valer.
     */
    private static function matterKeptBy(string $matterId): bool
    {
        return Matter::admin()->where('id', $matterId)->where('visibility', '<>', 'PUBLIC')->exists()
            && (ContactMessage::admin()->where('matterId', $matterId)->exists() || OdsignEnvelope::admin()->where('matterId', $matterId)->exists());
    }

    /**
     * Documentos excluídos no período que ainda têm registro ou arquivo a apagar. Fica de fora a via assinada da
     * assinatura digital descontinuada: o arquivo dela sai com o expurgo daquele arquivo.
     */
    public static function expiredDocuments(?Carbon $from, Carbon $until, ?string $onlyTenant = null): Builder
    {
        return Document::admin()->whereNotNull('deletedAt')->where('deletedAt', '<', $until)
            ->when($from, static fn ($q) => $q->where('deletedAt', '>=', $from))
            ->when($onlyTenant, static fn ($q) => $q->where('tenantId', $onlyTenant))
            ->where(static fn ($q) => $q->whereNull('storageKey')->orWhere('storageKey', 'not like', 'tenants/%/signatures/%'))
            ->where(static fn ($q) => $q->whereNotNull('storageKey')->orWhere(static fn ($w) => $w->whereNull('sourceKey')->whereDoesntHave('odsignEnvelopes')));
    }

    /**
     * Apaga o arquivo do armazenamento e o registro. Boleto (`sourceKey`) e contrato assinado ficam só como marca, sem
     * arquivo nem texto: sem ela, a rotina que os guarda traria de volta o que o escritório excluiu. Se o arquivo não
     * puder ser apagado, o documento fica para a próxima rodada.
     */
    public function purgeDocuments(Builder $expired): int
    {
        $purged = 0;
        $cursor = '';
        do {
            $rows = (clone $expired)->where('id', '>', $cursor)->orderBy('id')->limit(self::BATCH)->withExists('odsignEnvelopes')->get(['id', 'storageKey', 'sourceKey']);
            foreach ($rows as $row) {
                $cursor = $row->id;
                try {
                    if ($row->storageKey) {
                        $this->storage->remove($row->storageKey);
                    }
                    $document = Document::admin()->where('id', $row->id)->whereNotNull('deletedAt');
                    $purged += $row->sourceKey || $row->odsign_envelopes_exists
                        ? $document->update(['description' => 'Documento apagado', 'fileName' => null, 'storageKey' => null, 'contentHtml' => null, 'url' => null, 'contactId' => null])
                        : $document->delete();
                } catch (Throwable $e) {
                    Log::error("trash.purge: documento {$row->id}: ".$e->getMessage());
                }
            }
        } while ($rows->count() === self::BATCH);

        return $purged;
    }

    /**
     * Antes de o atendimento sair de vez: atividades e documentos ligados a ele herdam a restrição do processo do
     * atendimento (`restrictedMatterId`), senão ficariam visíveis a todo o escritório quando o vínculo cair. O atendimento
     * fica (oculto, sem sair da lixeira) quando a restrição dele não tem como passar adiante: item ligado também a outro
     * processo (a regra exige ver os dois, e só cabe um) ou honorário e despesa (sem a coluna) de fora do mesmo processo.
     */
    private static function releaseConsultation(string $id): bool
    {
        $c = Consultation::admin()->where('id', $id)->first(['id', 'tenantId', 'matterId', 'restrictedMatterId']);
        $restriction = $c?->matterId ?? $c?->restrictedMatterId;
        if (! $c || $restriction === null) {
            return true;
        }
        foreach ([Honorary::class, Expense::class] as $billing) {
            if ($billing::admin()->where('tenantId', $c->tenantId)->where('consultationId', $id)
                ->where(static fn ($q) => $q->whereNull('matterId')->orWhere('matterId', '<>', $restriction))->exists()) {
                return false;
            }
        }
        foreach ([Activity::class, Document::class] as $model) {
            $elsewhere = $model::admin()->where('tenantId', $c->tenantId)->where('consultationId', $id)->where(static fn ($q) => $q
                ->where(static fn ($w) => $w->whereNotNull('matterId')->where('matterId', '<>', $restriction))
                ->orWhere(static fn ($w) => $w->whereNull('matterId')->whereNotNull('restrictedMatterId')->where('restrictedMatterId', '<>', $restriction)))->exists();
            if ($elsewhere) {
                return false;
            }
        }
        foreach ([Activity::class, Document::class] as $model) {
            $model::admin()->where('tenantId', $c->tenantId)->where('consultationId', $id)->whereNull('matterId')->whereNull('restrictedMatterId')
                ->update(['restrictedMatterId' => $restriction]);
        }

        return true;
    }

    /**
     * Processo em segredo de justiça com publicação ou envelope de assinatura: o registro fica, oculto e sem os dados,
     * porque é ele que diz que os dois são sigilosos e os mantém fora do Assistente.
     */
    private static function secrecyKeptBy(string $tenantId, string $matterId): bool
    {
        $m = Matter::admin()->where('tenantId', $tenantId)->where('id', $matterId)->where('judicialSecrecy', true)->first(['id', 'cnjNumber']);
        if ($m === null) {
            return false;
        }
        // O número dele e os dos recursos e desdobramentos: por eles a publicação sem vínculo é reconhecida.
        $numbers = [$m->cnjNumber, ...MatterInstance::admin()->where('tenantId', $tenantId)->where('matterId', $matterId)->pluck('cnjNumber')->all()];
        $numbers = array_values(array_filter(array_map(Validators::onlyDigits(...), $numbers)));

        return OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('matterId', $matterId)->exists()
            || Publication::admin()->where('tenantId', $tenantId)->where('status', '!=', 'EXCLUDED')
                ->where(static fn ($q) => $q->where('matterId', $matterId)->orWhereIn('cnjNumber', $numbers))->exists();
    }

    /** `Consultation.clientIds` é lista, sem chave estrangeira: o contato citado num atendimento não sai de vez. */
    private static function contactInConsultations(string $tenantId, string $contactId): bool
    {
        return Consultation::admin()->where('tenantId', $tenantId)->whereRaw('"clientIds" @> ARRAY[?]::text[]', [$contactId])->exists();
    }

    /**
     * Lançamento, cálculo, envelope de assinatura, documento, conta financeira (gestor), acesso ao Portal ou cobrança com o
     * contato: o banco apagaria só o vínculo (fica nulo), e o
     * recebimento ou o cálculo perderiam de quem são. O contato fica, oculto, enquanto houver um deles.
     */
    private static function contactKeptBy(string $tenantId, string $contactId): bool
    {
        return FinancialEntry::admin()->where('tenantId', $tenantId)->where('counterpartId', $contactId)->exists()
            || DebtCalculation::admin()->where('tenantId', $tenantId)->where('contactId', $contactId)->exists()
            || RgpsCalculation::admin()->where('tenantId', $tenantId)->where('contactId', $contactId)->exists()
            || OdsignEnvelope::admin()->where('tenantId', $tenantId)->where('contactId', $contactId)->exists()
            // Documento: `contactId` sem chave estrangeira; apagar o contato deixaria o documento sem cliente.
            || Document::admin()->where('tenantId', $tenantId)->where('contactId', $contactId)->exists()
            // Gestor de conta financeira, usuário do Portal e cobrança: o banco também anularia o vínculo.
            || FinancialAccount::admin()->where('tenantId', $tenantId)->where('managerContactId', $contactId)->exists()
            || Membership::admin()->where('tenantId', $tenantId)->where('contactId', $contactId)->exists()
            || ProviderCharge::admin()->where('tenantId', $tenantId)->where('contactId', $contactId)->exists();
    }

    /**
     * Apaga os dados do processo que sai de vez: partes, andamentos, instâncias, demandas, buscas, comentários e as atividades
     * que ficaram presas a ele (prazos e audiências da lixeira e os registros). Os registros saem junto: soltos do processo,
     * ficariam visíveis a todo o escritório mesmo vindo de processo privado.
     */
    private function purgeMatterData(string $matterId): void
    {
        try {
            $files = Db::adminTx(static function () use ($matterId) {
                foreach ([Movement::class, Demand::class, MatterParty::class, LawsuitMonitor::class, Comment::class, RecordFollower::class] as $child) {
                    $child::admin()->where('matterId', $matterId)->delete();
                }
                // Em segredo de justiça, os números dos recursos ficam com o registro, para reconhecer as publicações deles;
                // quando ele sai, o banco os apaga junto.
                MatterInstance::admin()->where('matterId', $matterId)
                    ->where(static fn ($q) => $q->whereNull('cnjNumber')->orWhereHas('matter', static fn ($m) => $m->where('judicialSecrecy', false)))->delete();
                $ids = Activity::admin()->where('matterId', $matterId)->pluck('id')->all();
                $files = $ids === [] ? collect() : ActivityAttachment::admin()->whereIn('activityId', $ids)->get(['storageKey', 'sizeBytes', 'tenantId']);
                if ($ids !== []) {
                    Activity::admin()->whereIn('id', $ids)->delete();
                }

                return $files;
            });
        } catch (Throwable $e) {
            Log::error('trash.purge: processo '.$matterId.': '.$e->getMessage());

            return;
        }
        foreach ($files as $file) {
            try {
                $this->storage->remove($file->storageKey);
                $this->limits->addStorage(-$file->sizeBytes, $file->tenantId);
            } catch (Throwable $e) {
                Log::error('trash.purge: anexo de atividade não removido: '.$e->getMessage());
            }
        }
    }

    /**
     * O registro do processo que fica depois dos 30 dias perde o que identifica o caso: seguem só o número, as marcas de
     * sigilo e de visibilidade e os responsáveis, que dizem quem pode ver o que ainda aponta para ele.
     */
    private function stripMatter(string $matterId): void
    {
        try {
            Matter::admin()->where('id', $matterId)->update([
                'title' => 'Processo excluído', 'tagIds' => '{}',
            ] + array_fill_keys(['notes', 'subject', 'actionType', 'folderId', 'instance', 'courtId', 'courtDivision', 'courtBranch', 'courtForum', 'tribunalUrl',
                'claimValue', 'convictionValue', 'distributedAt', 'fromConsultationId'], null));
        } catch (Throwable $e) {
            Log::error('trash.purge: processo '.$matterId.': '.$e->getMessage());
        }
    }

    /** @param array<string, mixed> $d */
    public function purgeJob(array $d): array
    {
        return $this->purge(isset($d['now']) ? Carbon::parse($d['now']) : Carbon::now(), $d['tenantId'] ?? null);
    }
}
