<?php

namespace App\Core\Console;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\HearingSuggestionFeedback;
use App\Models\Movement;
use App\Modules\Matters\AutomaticMovements;
use Illuminate\Console\Command;

/**
 * Limpeza dos andamentos repetidos da migração: o histórico importado (chave `legacy:`) que a coleta gravou de novo antes
 * de reconhecer a chave antiga (AutomaticMovements::legacyDuplicates).
 *
 * Não roda sozinho, nem no setup. Sem `--executar`, só conta. Com `--executar`, exige `--confirmar=LIMPAR`. De cada par
 * fica uma linha, com as chaves das duas: a importada, ou a da coleta quando só ela está em aviso, atividade, voto de
 * sugestão ou compartilhamento. O par com uso nas duas linhas não é tocado. Rode antes um backup do banco.
 */
class CleanLegacyMovementsCommand extends Command
{
    protected $signature = 'orvya:limpar-andamentos-repetidos
        {--escritorio= : limita a um escritório (ID)}
        {--executar : remove de fato; sem a opção, apenas simula}
        {--confirmar= : precisa ser LIMPAR junto com --executar}';

    protected $description = 'Conta (e, com confirmação, remove) os andamentos da migração que a coleta gravou de novo';

    public function handle(AuditService $audit): int
    {
        $execute = (bool) $this->option('executar');
        if ($execute && $this->option('confirmar') !== 'LIMPAR') {
            $this->error('Confirme com --confirmar=LIMPAR.');

            return self::FAILURE;
        }
        $tenants = Movement::admin()->where('sourceKey', 'like', AutomaticMovements::LEGACY_KEY_PREFIX.'%')
            ->when($this->option('escritorio'), static fn ($q, $id) => $q->where('tenantId', $id))
            ->distinct()->orderBy('tenantId')->pluck('tenantId');
        $rows = [];
        foreach ($tenants as $tenantId) {
            $count = ['matters' => 0, 'pairs' => 0, 'removed' => 0, 'inUse' => 0];
            $matters = Movement::admin()->where('tenantId', $tenantId)->where('sourceKey', 'like', AutomaticMovements::LEGACY_KEY_PREFIX.'%')
                ->distinct()->orderBy('matterId')->pluck('matterId');
            foreach ($matters as $matterId) {
                // Mesma trava da gravação dos andamentos: a coleta do processo espera ou é esperada.
                $found = Db::adminTx(fn () => $this->clean($tenantId, $matterId, $execute));
                $count['matters'] += $found['pairs'] > 0 ? 1 : 0;
                foreach ($found as $key => $value) {
                    $count[$key] += $value;
                }
            }
            if ($count['pairs'] > 0) {
                $rows[] = [$tenantId, ...array_values($count)];
            }
            if ($execute && $count['removed'] > 0) {
                $audit->log(['action' => 'movements.legacyDuplicates.clean', 'entity' => 'Movement', 'tenantId' => $tenantId, 'after' => $count]);
            }
        }
        $total = static fn (int $column) => array_sum(array_column($rows, $column));
        $this->table(['Escritório', 'Processos', 'Pares repetidos', $execute ? 'Removidos' : 'A remover', 'Mantidos por uso nas duas linhas'], [...$rows, ['Total', $total(1), $total(2), $total(3), $total(4)]]);
        if (! $execute) {
            $this->warn('Simulação: nada foi removido. Para limpar: --executar --confirmar=LIMPAR (com backup feito).');
        }

        return self::SUCCESS;
    }

    /** @return array{pairs: int, removed: int, inUse: int} */
    private function clean(string $tenantId, string $matterId, bool $execute): array
    {
        if ($execute) {
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?,0))', [$tenantId.':'.$matterId]);
        }
        $pairs = AutomaticMovements::legacyDuplicates(Movement::admin()->where('tenantId', $tenantId)->where('matterId', $matterId)->where('source', 'AUTOMATIC')
            ->orderBy('createdAt')->orderBy('id')->get()->all());
        $used = $pairs === [] ? [] : $this->used($tenantId, $matterId, array_column(array_merge(...$pairs), 'id'));
        $result = ['pairs' => count($pairs), 'removed' => 0, 'inUse' => 0];
        foreach ($pairs as [$legacy, $copy]) {
            $inUse = static fn (Movement $row) => $row->shareWithClient || isset($used[$row->id]);
            if ($inUse($legacy) && $inUse($copy)) {
                $result['inUse']++;

                continue;
            }
            $result['removed']++;
            if (! $execute) {
                continue;
            }
            [$kept, $removed] = $inUse($copy) ? [$copy, $legacy] : [$legacy, $copy];
            // Pela mesma chave, o texto do tribunal pode ter sido corrigido depois da migração: vale o da coleta.
            $latest = ($copy->provenance['provisional'] ?? false) === true ? $kept : $copy;
            Movement::admin()->where('tenantId', $tenantId)->where('id', $removed->id)->delete();
            Movement::admin()->where('tenantId', $tenantId)->where('id', $kept->id)->update([
                'occurredAt' => $latest->occurredAt, 'contentHtml' => $latest->contentHtml,
                'provenance' => JsonValue::encode(AutomaticMovements::mergedProvenance($kept, $removed)),
            ]);
        }
        if ($execute && $result['removed'] > 0) {
            Db::admin()->update('UPDATE "Matter" m SET "lastMovementAt" = l.at FROM (SELECT max("occurredAt") at FROM "Movement" WHERE "tenantId" = ? AND "matterId" = ?) l WHERE m.id = ? AND m."tenantId" = ? AND m."lastMovementAt" IS DISTINCT FROM l.at', [$tenantId, $matterId, $matterId, $tenantId]);
        }

        return $result;
    }

    /** @param list<string> $ids @return array<string, true> */
    private function used(string $tenantId, string $matterId, array $ids): array
    {
        $used = [
            ...Activity::admin()->where('tenantId', $tenantId)->whereIn('sourceMovementId', $ids)->pluck('sourceMovementId')->all(),
            ...HearingSuggestionFeedback::admin()->where('tenantId', $tenantId)->whereIn('movementId', $ids)->pluck('movementId')->all(),
        ];
        foreach (Alert::admin()->where('tenantId', $tenantId)->whereRaw('"movementIds" && ?::text[]', [Db::arrayParam($ids)])->get(['id', 'movementIds']) as $alert) {
            array_push($used, ...$alert->movementIds);
        }

        return array_fill_keys($used, true);
    }
}
