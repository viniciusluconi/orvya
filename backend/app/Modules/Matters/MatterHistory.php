<?php

namespace App\Modules\Matters;

use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\FieldHistory;
use App\Core\Shared\Matters;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\StakeholderRole;
use Illuminate\Database\Eloquent\ModelNotFoundException;

/** Antes e depois do processo para o histórico da ficha, com as partes, que ficam em outra tabela. */
class MatterHistory
{
    public function __construct(private AuditService $audit) {}

    /** @return array<string, mixed> campos com histórico e as partes, cada uma pela própria chave */
    public static function snapshot(string $id): array
    {
        return self::snapshots([$id])[$id] ?? throw (new ModelNotFoundException)->setModel(Matter::class, [$id]);
    }

    /**
     * @param  list<string>  $ids
     * @return array<string, array<string, mixed>> por processo, como em `snapshot`
     */
    private static function snapshots(array $ids): array
    {
        $parties = MatterParty::query()->whereIn('matterId', $ids)->orderBy('id')->get(['matterId', 'contactId', 'roleId', 'pole', 'isClient', 'isMainClient']);
        $roles = StakeholderRole::query()->whereIn('id', $parties->pluck('roleId')->filter()->unique()->all())->pluck('name', 'id');
        $byMatter = [];
        foreach ($parties as $p) {
            // Polo como na ficha: o gravado ou, nos registros antigos, o da qualificação.
            $party = ['contactId' => $p->contactId, 'roleId' => $p->roleId, 'pole' => $p->pole ?? Matters::matterPartyPole($roles[$p->roleId] ?? null), 'isClient' => $p->isClient, 'isMainClient' => $p->isMainClient];
            $byMatter[$p->matterId][json_encode($party)] = $party;
        }
        $out = [];
        foreach (Matter::query()->whereIn('id', $ids)->get() as $matter) {
            $out[$matter->id] = ['parties' => $byMatter[$matter->id] ?? []] + FieldHistory::snapshot('Matter', $matter);
        }

        return $out;
    }

    /**
     * Só o que mudou. Das partes ficam as que saíram ou eram diferentes (antes) e as que entraram ou mudaram (depois).
     *
     * @param  array<string, mixed>  $before
     * @param  array<string, mixed>  $after
     * @return array{0: array<string, mixed>, 1: array<string, mixed>}
     */
    public static function changes(array $before, array $after): array
    {
        return FieldHistory::changes(
            'Matter',
            ['parties' => array_values(array_diff_key($before['parties'], $after['parties']))] + $before,
            ['parties' => array_values(array_diff_key($after['parties'], $before['parties']))] + $after,
        );
    }

    /** Executa a alteração do processo numa transação e grava no histórico o que ela mudou. */
    public function record(string $id, callable $change): void
    {
        $this->recordMany([$id], $change);
    }

    /**
     * O mesmo para uma rotina que muda vários processos de uma vez.
     *
     * @template T
     *
     * @param  list<string>  $ids
     * @param  callable(): T  $change
     * @return T
     */
    public function recordMany(array $ids, callable $change): mixed
    {
        [$result, $rows] = Db::tx(static function () use ($ids, $change) {
            Matter::query()->whereIn('id', $ids)->orderBy('id')->lockForUpdate()->get(['id']);
            $before = self::snapshots($ids);
            $result = $change();
            $rows = [];
            foreach (self::snapshots($ids) as $id => $after) {
                [$old, $new] = self::changes($before[$id], $after);
                if ($new !== []) {
                    $rows[] = ['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $id, 'before' => $old, 'after' => $new];
                }
            }

            return [$result, $rows];
        });
        $this->audit->logMany($rows);

        return $result;
    }
}
