<?php

namespace App\Modules\Matters;

use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Db;
use App\Core\Support\Js;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\Movement;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

/** Gravação dos andamentos vindos dos tribunais (automatic-movements.ts). */
final class AutomaticMovements
{
    /** Prefixo das chaves dos andamentos importados do sistema anterior (infra/scripts/legacy-import). */
    public const LEGACY_KEY_PREFIX = 'legacy:';

    private static function escapeHtml(string $text): string
    {
        return str_replace(['&', '<', '>'], ['&amp;', '&lt;', '&gt;'], $text);
    }

    /**
     * Título (primeira linha) em negrito e cada linha seguinte quebrada; "Movimentado por:" sempre em linha própria.
     * Mantém a estrutura da migração 20261030150000_court_movement_lines e normaliza espaços horizontais.
     */
    public static function courtMovementHtml(string $text): string
    {
        $lines = [];
        foreach (preg_split('/\r?\n/', (string) preg_replace('/[\s\x{FEFF}]+(?=Movimentado por:)/u', "\n", $text)) ?: [] as $line) {
            $line = Js::trim((string) preg_replace('/[\t \x{00a0}]+/u', ' ', $line));
            if ($line !== '') {
                $lines[] = self::escapeHtml($line);
            }
        }
        if ($lines === []) {
            return '<p></p>';
        }
        $title = array_shift($lines);

        return '<p>'.implode('<br>', ["<strong>$title</strong>", ...$lines]).'</p>';
    }

    /** Chave de identidade: instante em ISO com milissegundos e conteúdo com espaços horizontais normalizados. */
    private static function identityOf(Carbon $at, string $html): string
    {
        return $at->copy()->utc()->format('Y-m-d\TH:i:s.v\Z').'|'.preg_replace('/[\t \x{00a0}]+/u', ' ', $html);
    }

    /** @return list<string> */
    private static function aliasesOf(object $row): array
    {
        $aliases = is_array($row->provenance) ? ($row->provenance['sourceKeys'] ?? null) : null;
        if (! is_array($aliases) || ! array_is_list($aliases)) {
            return [];
        }

        return array_values(array_filter($aliases, is_string(...)));
    }

    /**
     * Histórico migrado do sistema anterior: a chave é `legacy:<chave da fonte>` e a procedência traz `legacy`.
     * Sem reconhecer `legacy:X` como `X`, a primeira coleta regravava o histórico inteiro.
     */
    private static function isLegacy(object $row): bool
    {
        return (is_array($row->provenance) && ($row->provenance['legacy'] ?? null) === true)
            || ($row->sourceKey !== null && str_starts_with($row->sourceKey, self::LEGACY_KEY_PREFIX));
    }

    /** @return list<string> */
    private static function keysOf(object $row): array
    {
        $keys = [];
        if (Js::truthy($row->sourceKey)) {
            $keys[] = $row->sourceKey;
        }
        if ($row->sourceKey !== null && str_starts_with($row->sourceKey, self::LEGACY_KEY_PREFIX)) {
            $keys[] = substr($row->sourceKey, strlen(self::LEGACY_KEY_PREFIX));
        }

        return [...$keys, ...self::aliasesOf($row)];
    }

    /**
     * Pares gravados antes de a coleta reconhecer o histórico migrado: o andamento `legacy:` e a cópia da coleta. Pela
     * mesma chave ou, no legado ainda sem outra chave, pelo mesmo texto e horário, um a um (como na gravação: dois eventos
     * distintos podem ser iguais). Só na mesma instância.
     *
     * @param  list<Movement>  $rows  andamentos automáticos de um processo, em ordem de criação
     * @return list<array{0: Movement, 1: Movement}> [legado, cópia]
     */
    public static function legacyDuplicates(array $rows): array
    {
        $isMigrated = static fn (Movement $row) => str_starts_with((string) $row->sourceKey, self::LEGACY_KEY_PREFIX);
        $legacy = array_filter($rows, $isMigrated);
        $byKey = $byContent = [];
        foreach ($rows as $row) {
            if (! $isMigrated($row) && $row->sourceKey !== null) {
                $byKey[$row->instanceId.'|'.$row->sourceKey] = $row;
                $byContent[$row->instanceId.'|'.self::identityOf($row->occurredAt, $row->contentHtml)][] = $row;
            }
        }
        $pairs = $paired = [];
        foreach ($legacy as $index => $row) {
            foreach (self::keysOf($row) as $key) {
                $copy = $byKey[$row->instanceId.'|'.$key] ?? null;
                if ($copy && ! isset($paired[$copy->id])) {
                    $pairs[] = [$row, $copy];
                    $paired[$copy->id] = true;
                    unset($legacy[$index]);
                    break;
                }
            }
        }
        foreach ($legacy as $row) {
            if (self::aliasesOf($row) !== []) {
                continue;
            }
            foreach ($byContent[$row->instanceId.'|'.self::identityOf($row->occurredAt, $row->contentHtml)] ?? [] as $copy) {
                if (! isset($paired[$copy->id])) {
                    $pairs[] = [$row, $copy];
                    $paired[$copy->id] = true;
                    break;
                }
            }
        }

        return $pairs;
    }

    /** Procedência de quem fica, com as chaves das duas linhas: a próxima coleta não regrava o que saiu. @return array<string, mixed> */
    public static function mergedProvenance(Movement $kept, Movement $removed): array
    {
        $aliases = array_values(array_unique(array_filter([...self::aliasesOf($kept), ...self::keysOf($removed)],
            static fn (string $key) => $key !== $kept->sourceKey && ! str_starts_with($key, self::LEGACY_KEY_PREFIX))));

        return [...(is_array($kept->provenance) ? $kept->provenance : []), 'sourceKeys' => $aliases];
    }

    /**
     * Número do evento no tribunal, lido da chave do próprio andamento ("TJPR:PROJUDI:12", "TJSC:EPROC:7",
     * "TJPR:PROJUDI:G2:4", "TJRR:PROJUDI:9:2" quando a sequência se repete, "PDPJ:TJPR:G1:<origem>:3"). Toda coleta
     * grava essa chave (cadastro, busca, monitoramento e sincronização). Nulo nas fontes sem numeração (PJe, e-SAJ,
     * tribunais superiores), cuja chave é data e resumo do texto, nos manuais e nas publicações.
     */
    public static function eventNumberOf(Movement $movement): ?int
    {
        if ($movement->source !== 'AUTOMATIC') {
            return null;
        }
        foreach (self::keysOf($movement) as $key) {
            if (preg_match('/^(?:[A-Z0-9_]+:(?:PROJUDI|EPROC):(?:(?:G2|TR|SUP):)?|PDPJ:[^:]*:[^:]*:[^:]*:)(\d{1,9})(?::\d{1,4})?$/D', $key, $m)) {
                return (int) $m[1];
            }
        }

        return null;
    }

    private static function parseInstant(mixed $value): Carbon
    {
        // `Carbon::parse('')` e termos relativos valeriam como agora; em `new Date()` são inválidos.
        if (! is_string($value) || ! preg_match('/^[0-9]/', $value)) {
            throw new RuntimeException('Invalid court movement date');
        }
        try {
            $at = Carbon::parse($value)->utc();
        } catch (Throwable) {
            throw new RuntimeException('Invalid court movement date');
        }

        // Date do JavaScript tem resolução de milissegundos, e a coluna também.
        return $at->setMicrosecond(intdiv($at->micro, 1000) * 1000);
    }

    /**
     * Caminho único de importação do monitoramento, das buscas iniciais e das instâncias automáticas.
     * Chame dentro de `Db::tx`; com `$connection = 'admin'` (coleta do monitoramento, que grava andamentos,
     * alerta e marca d'água no mesmo commit), dentro de `Db::adminTx`.
     *
     * @param  list<array{occurredAt: string, text: string, sourceKey?: ?string, source?: ?string, provisional?: ?bool, loadedAt?: ?string}>  $movements
     * @return list<array<string, mixed>> linhas novas gravadas
     */
    public static function persistCourtMovements(string $tenantId, string $matterId, array $movements, ?string $instanceId = null, string $connection = 'pgsql'): array
    {
        $on = static fn (string $model) => $connection === 'admin' ? $model::admin() : $model::query();
        ($connection === 'admin' ? Db::admin() : Db::app())->statement('SELECT pg_advisory_xact_lock(hashtextextended(?,0))', [$tenantId.':'.$matterId]);
        if ($instanceId && ! $on(MatterInstance::class)->where('id', $instanceId)->where('tenantId', $tenantId)->where('matterId', $matterId)->exists()) {
            throw new RuntimeException('Court movement instance does not belong to matter');
        }
        $existing = $on(Movement::class)->where('tenantId', $tenantId)->where('matterId', $matterId)->where('source', 'AUTOMATIC')
            ->get(['id', 'occurredAt', 'contentHtml', 'sourceKey', 'provenance'])
            ->map(static fn (Movement $m) => (object) ['id' => $m->id, 'occurredAt' => $m->occurredAt, 'contentHtml' => $m->contentHtml, 'sourceKey' => $m->sourceKey, 'provenance' => $m->provenance])
            ->all();

        /** @var array<string, object> $keys */
        $keys = [];
        foreach ($existing as $row) {
            foreach (self::keysOf($row) as $key) {
                $keys[$key] = $row;
            }
        }
        /** @var array<string, object> $identities */
        $identities = [];
        foreach ($existing as $row) {
            $identities[self::identityOf($row->occurredAt, $row->contentHtml)] = $row;
        }
        $fresh = [];
        $pending = [];
        $updates = [];

        foreach ($movements as $movement) {
            $occurredAt = self::parseInstant($movement['occurredAt'] ?? '');
            // Item sem texto não é gravado, mas não derruba a coleta inteira (que repetiria a falha a cada rodada).
            if (Js::trim((string) ($movement['text'] ?? '')) === '') {
                continue;
            }
            $contentHtml = self::courtMovementHtml($movement['text']);
            $identity = self::identityOf($occurredAt, $contentHtml);
            $provenance = ['source' => $movement['source'] ?? 'court', 'provisional' => $movement['provisional'] ?? false];
            if (Js::truthy($movement['loadedAt'] ?? null)) {
                $provenance['loadedAt'] = $movement['loadedAt'];
            }
            $sourceKeyIn = Js::truthy($movement['sourceKey'] ?? null) ? $movement['sourceKey'] : null;
            $sameContent = $identities[$identity] ?? null;
            $contentProvenance = $sameContent && is_array($sameContent->provenance) ? $sameContent->provenance : [];
            // Sequências distintas da mesma fonte podem ter texto e horário iguais: são eventos
            // diferentes. O conteúdo é fallback para legados sem chave e confirmação entre fontes.
            // O legado usava outro esquema de chave em parte das fontes: o mesmo texto e horário o confirmam uma
            // única vez (depois disso ele ganha a chave atual como alias e um segundo evento igual é gravado).
            $legacyMatch = $sameContent !== null && self::isLegacy($sameContent) && self::aliasesOf($sameContent) === [];
            $previous = ($sourceKeyIn !== null ? ($keys[$sourceKeyIn] ?? null) : null)
                ?? (($sameContent !== null && ($legacyMatch || $sourceKeyIn === null || ! Js::truthy($sameContent->sourceKey) || ! Js::truthy($contentProvenance['source'] ?? null) || $contentProvenance['source'] !== $provenance['source'] || Js::truthy($contentProvenance['provisional'] ?? null))) ? $sameContent : null);

            if ($previous !== null) {
                $old = is_array($previous->provenance) ? $previous->provenance : [];
                // Uma fonte provisória não rebaixa um registro já confirmado. Correções da mesma
                // chave preservam ID, anotações, compartilhamento e não são tratadas como novidade.
                $canUpdate = (! Js::truthy($movement['provisional'] ?? null) || Js::truthy($old['provisional'] ?? null))
                    && (! Js::truthy($old['source'] ?? null) || $old['source'] === $provenance['source'] || Js::truthy($old['provisional'] ?? null));
                $sourceKey = $previous->sourceKey ?? $sourceKeyIn;
                $aliases = array_values(array_unique([...self::aliasesOf($previous), ...($sourceKeyIn !== null && $sourceKeyIn !== $sourceKey ? [$sourceKeyIn] : [])]));
                // Retém também a chave da fonte que confirmou o mesmo evento. Se o texto dela
                // mudar depois, a próxima coleta ainda encontra o registro original.
                $nextProvenance = array_merge($old, $canUpdate ? $provenance : [], $aliases !== [] ? ['sourceKeys' => $aliases] : []);
                $data = [
                    'occurredAt' => $canUpdate ? $occurredAt : $previous->occurredAt,
                    'contentHtml' => $canUpdate ? $contentHtml : $previous->contentHtml,
                    'sourceKey' => $sourceKey,
                    'provenance' => $nextProvenance,
                ];
                $changed = ! $previous->occurredAt->eq($data['occurredAt']) || $previous->contentHtml !== $data['contentHtml'] || $previous->sourceKey !== $sourceKey
                    || count($aliases) !== count(self::aliasesOf($previous))
                    || ($canUpdate && (Js::truthy($old['provisional'] ?? null) !== $provenance['provisional'] || ($old['source'] ?? null) !== $provenance['source']));
                if ($changed) {
                    unset($identities[self::identityOf($previous->occurredAt, $previous->contentHtml)]);
                    foreach ($data as $field => $value) {
                        $previous->{$field} = $value;
                    }
                    $identities[self::identityOf($data['occurredAt'], $data['contentHtml'])] = $previous;
                    if (Js::truthy($sourceKey)) {
                        $keys[$sourceKey] = $previous;
                    }
                    foreach ($aliases as $alias) {
                        $keys[$alias] = $previous;
                    }
                    if (! isset($pending[$previous->id])) {
                        $updates[$previous->id] = $data;
                    }
                }

                continue;
            }

            $row = (object) [
                'id' => (string) Str::uuid(),
                'tenantId' => $tenantId,
                'matterId' => $matterId,
                'instanceId' => $instanceId,
                'source' => 'AUTOMATIC',
                'sourceKey' => $sourceKeyIn,
                'occurredAt' => $occurredAt,
                'contentHtml' => $contentHtml,
                'provenance' => $provenance,
            ];
            $fresh[] = $row;
            $pending[$row->id] = true;
            $identities[$identity] = $row;
            if ($row->sourceKey !== null) {
                $keys[$row->sourceKey] = $row;
            }
        }

        foreach ($updates as $id => $data) {
            $on(Movement::class)->where('id', $id)->where('tenantId', $tenantId)->where('matterId', $matterId)
                ->update(['provenance' => JsonValue::encode($data['provenance'])] + $data);
        }
        $rows = array_map(static fn (object $row) => (array) $row, $fresh);
        if ($rows !== []) {
            Movement::insertRows($rows, $connection === 'admin' ? 'admin' : null);
        }
        $last = $on(Movement::class)->where('tenantId', $tenantId)->where('matterId', $matterId)->max('occurredAt');
        $on(Matter::class)->where('id', $matterId)->where('tenantId', $tenantId)->update(['lastMovementAt' => $last]);

        return $rows;
    }
}
