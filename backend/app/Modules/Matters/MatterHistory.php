<?php

namespace App\Modules\Matters;

use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\FieldHistory;
use App\Core\Shared\Matters;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\StakeholderRole;

/** Antes e depois do processo para o histórico da ficha, com as partes, que ficam em outra tabela. */
class MatterHistory
{
    public function __construct(private AuditService $audit) {}

    /** @return array<string, mixed> campos com histórico e as partes, cada uma pela própria chave */
    public static function snapshot(string $id): array
    {
        $rows = MatterParty::query()->where('matterId', $id)->orderBy('id')->get(['contactId', 'roleId', 'pole', 'isClient', 'isMainClient']);
        $roles = StakeholderRole::query()->whereIn('id', $rows->pluck('roleId')->filter()->unique()->all())->pluck('name', 'id');
        $parties = [];
        foreach ($rows as $p) {
            // Polo como na ficha: o gravado ou, nos registros antigos, o da qualificação.
            $party = ['contactId' => $p->contactId, 'roleId' => $p->roleId, 'pole' => $p->pole ?? Matters::matterPartyPole($roles[$p->roleId] ?? null), 'isClient' => $p->isClient, 'isMainClient' => $p->isMainClient];
            $parties[json_encode($party)] = $party;
        }

        return ['parties' => $parties] + FieldHistory::snapshot('Matter', Matter::query()->findOrFail($id));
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
        [$old, $new] = Db::tx(static function () use ($id, $change) {
            Matter::query()->where('id', $id)->lockForUpdate()->first(['id']);
            $before = self::snapshot($id);
            $change();

            return self::changes($before, self::snapshot($id));
        });
        if ($new !== []) {
            $this->audit->log(['action' => 'matter.update', 'entity' => 'Matter', 'entityId' => $id, 'before' => $old, 'after' => $new]);
        }
    }
}
