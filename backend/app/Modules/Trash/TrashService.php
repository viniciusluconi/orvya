<?php

namespace App\Modules\Trash;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Models\Activity;
use App\Models\AuditLog;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Demand;
use App\Models\Document;
use App\Models\Expense;
use App\Models\Honorary;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\Movement;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Matters\MatterRows;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Lixeira de 30 dias de contatos, processos e atendimentos. Excluir é exclusão lógica (`deletedAt`); a lixeira mostra o
 * que a pessoa pode excluir e restaura. O processo volta com partes, andamentos, instâncias e demandas, e reata os
 * prazos, audiências, tarefas, atendimentos, documentos e honorários que a exclusão soltou. A rotina diária apaga de
 * vez o que passou de 30 dias.
 */
class TrashService
{
    public const TYPES = ['CONTACT', 'MATTER', 'CONSULTATION'];

    public const DAYS = 30;

    /** Prefixo das ações auditadas de cada tipo. */
    private const ACTION = ['CONTACT' => 'contact', 'MATTER' => 'matter', 'CONSULTATION' => 'consultation'];

    private const ENTITY = ['CONTACT' => 'Contact', 'MATTER' => 'Matter', 'CONSULTATION' => 'Consultation'];

    public function __construct(private AuditService $audit) {}

    private static function since(): Carbon
    {
        return Carbon::now()->subDays(self::DAYS);
    }

    /** Registros na lixeira (até 30 dias) de um tipo. */
    private function deleted(string $type): Builder
    {
        $model = match ($type) {
            'CONTACT' => Contact::class,
            'MATTER' => Matter::class,
            default => Consultation::class,
        };

        return $model::query()->whereNotNull('deletedAt')->where('deletedAt', '>=', self::since());
    }

    /** A pessoa vê o registro excluído e pode excluí-lo (é quem restaura). */
    private function allowed(string $type, Model $row): bool
    {
        $member = Ctx::member();
        if (! Permissions::canDeleteRecord($member, $row)) {
            return false;
        }
        if ($type === 'MATTER') {
            return Permissions::canViewMatter($member, $row);
        }
        if ($type === 'CONSULTATION') {
            return Consultation::query()->where('id', $row->getKey())->where(ActivityUtils::visibleConsultationWhere($member))->exists();
        }

        return true;
    }

    /** @return list<array<string, mixed>> */
    public function list(string $type): array
    {
        $rows = $this->deleted($type)->orderByDesc('deletedAt')->limit(500)->get();
        $rows = $rows->filter(fn (Model $row) => $this->allowed($type, $row))->take(200)->values();
        $by = AuditLog::query()->where('entity', self::ENTITY[$type])->where('action', self::ACTION[$type].'.delete')
            ->whereIn('entityId', $rows->pluck('id')->all())->orderBy('createdAt')->pluck('actorId', 'entityId')->all();
        $names = $by !== [] ? User::admin()->whereIn('id', array_values(array_unique(array_filter($by))))->pluck('name', 'id')->all() : [];

        return $rows->map(static fn (Model $row) => [
            'id' => $row->getKey(),
            'type' => $type,
            'title' => (string) match ($type) {
                'CONTACT' => $row->name,
                'MATTER' => $row->title,
                default => $row->subject,
            },
            'subtitle' => $type === 'MATTER' ? $row->cnjNumber : null,
            'deletedAt' => $row->deletedAt->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'purgeAt' => $row->deletedAt->copy()->addDays(self::DAYS)->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'deletedByName' => isset($by[$row->getKey()]) ? ($names[$by[$row->getKey()]] ?? null) : null,
        ])->all();
    }

    public function restore(string $type, string $id): array
    {
        $row = $this->deleted($type)->where('id', $id)->first();
        if (! $row || ! $this->allowed($type, $row)) {
            throw Errors::notFound('Registro não encontrado na lixeira.');
        }
        $deletedAt = $row->deletedAt;
        $out = ['id' => $id, 'type' => $type];
        Db::tx(function () use ($type, $id, $deletedAt, &$out) {
            if ($type === 'MATTER') {
                $out += $this->restoreMatter($id, $deletedAt);

                return;
            }
            $model = $type === 'CONTACT' ? Contact::class : Consultation::class;
            $model::query()->where('id', $id)->update(['deletedAt' => null]);
        });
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
        // Só reata o que continua solto (ninguém o ligou a outro processo enquanto este estava na lixeira).
        $relink = static fn (string $model, array $ids) => $ids === [] ? 0 : $model::query()->whereIn('id', $ids)->whereNull('matterId')
            ->where(static fn ($q) => $q->whereNull('restrictedMatterId')->orWhere('restrictedMatterId', $id))
            ->update(['matterId' => $id, 'restrictedMatterId' => null]);
        $relinked = $relink(Activity::class, (array) ($unlinked['activities'] ?? []))
            + $relink(Consultation::class, (array) ($unlinked['consultations'] ?? []))
            + $relink(Document::class, (array) ($unlinked['documents'] ?? []));
        $children = (array) ($unlinked['children'] ?? []);
        if ($children !== []) {
            Matter::query()->whereIn('id', $children)->whereNull('parentMatterId')->whereNull('deletedAt')->update(['parentMatterId' => $id]);
        }
        $parent = $before['parentMatterId'] ?? null;
        if (is_string($parent) && Matter::query()->where('id', $parent)->whereNull('deletedAt')->exists()) {
            Matter::query()->where('id', $id)->update(['parentMatterId' => $parent]);
        }

        // O vínculo com o tribunal não volta sozinho: liberou a vaga do plano; a pessoa vincula de novo na ficha.
        return ['restoredActivities' => $activities, 'relinked' => $relinked, 'wasMonitored' => (bool) ($before['wasMonitored'] ?? false)];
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
        $purged = 0;
        $kept = 0;
        foreach (['MATTER' => Matter::class, 'CONSULTATION' => Consultation::class, 'CONTACT' => Contact::class] as $type => $model) {
            $rows = $model::admin()->whereNotNull('deletedAt')->where('deletedAt', '<', $limit)
                ->when($onlyTenant, static fn ($q) => $q->where('tenantId', $onlyTenant))->orderBy('deletedAt')->limit(500)->get(['id', 'tenantId']);
            foreach ($rows as $row) {
                try {
                    Db::adminTx(static function () use ($type, $model, $row) {
                        if ($type === 'MATTER') {
                            foreach ([Movement::class, Demand::class, MatterInstance::class, MatterParty::class, LawsuitMonitor::class] as $child) {
                                $child::admin()->where('matterId', $row->id)->delete();
                            }
                            Activity::admin()->where('matterId', $row->id)->whereNotNull('deletedAt')->delete();
                        }
                        $model::admin()->where('id', $row->id)->delete();
                    });
                    $purged++;
                } catch (Throwable $e) {
                    // Ainda referenciado (lançamento, parte de processo encerrado): fica oculto. Os dados do processo
                    // saem mesmo assim.
                    $kept++;
                    if ($type === 'MATTER') {
                        try {
                            Db::adminTx(static function () use ($row) {
                                foreach ([Movement::class, Demand::class, MatterInstance::class, MatterParty::class, LawsuitMonitor::class] as $child) {
                                    $child::admin()->where('matterId', $row->id)->delete();
                                }
                            });
                        } catch (Throwable $inner) {
                            Log::error('trash.purge: processo '.$row->id.': '.$inner->getMessage());
                        }
                    }
                }
            }
        }
        if ($purged || $kept) {
            $this->audit->log(['action' => 'trash.purge', 'after' => ['purged' => $purged, 'kept' => $kept, 'before' => $limit->toIso8601String()], 'tenantId' => $onlyTenant]);
        }

        return ['purged' => $purged, 'kept' => $kept];
    }

    /** @param array<string, mixed> $d */
    public function purgeJob(array $d): array
    {
        return $this->purge(isset($d['now']) ? Carbon::parse($d['now']) : Carbon::now(), $d['tenantId'] ?? null);
    }
}
