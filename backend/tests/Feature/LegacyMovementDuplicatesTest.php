<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Models\Alert;
use App\Models\Matter;
use App\Models\Movement;
use App\Modules\Matters\AutomaticMovements;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Limpeza dos andamentos da migração gravados de novo pela coleta (orvya:limpar-andamentos-repetidos). */
class LegacyMovementDuplicatesTest extends TestCase
{
    private string $tenantId;

    private Matter $matter;

    private function stored(string $key, string $at, string $text, array $provenance = [], bool $shared = false): string
    {
        return Movement::admin()->create(['tenantId' => $this->tenantId, 'matterId' => $this->matter->id, 'source' => 'AUTOMATIC', 'sourceKey' => $key, 'occurredAt' => Carbon::parse($at), 'contentHtml' => AutomaticMovements::courtMovementHtml($text), 'shareWithClient' => $shared, 'provenance' => ['source' => 'TJPR_PROJUDI', 'provisional' => false, ...(str_starts_with($key, 'legacy:') ? ['legacy' => true] : []), ...$provenance]])->id;
    }

    private function ids(): array
    {
        return Movement::admin()->where('matterId', $this->matter->id)->pluck('id')->all();
    }

    public function test_simula_conta_e_so_remove_com_confirmacao(): void
    {
        $owner = $this->createTenantWithOwner();
        $this->tenantId = $owner['tenant']->id;
        $this->matter = Matter::admin()->create(['tenantId' => $this->tenantId, 'type' => 'LAWSUIT', 'title' => 'Com histórico', 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        // Mesma chave, com o texto corrigido pelo tribunal depois da migração.
        $sameKey = $this->stored('legacy:TJPR:PROJUDI:1', '2026-01-01T13:00:00Z', 'JUNTADA');
        $sameKeyCopy = $this->stored('TJPR:PROJUDI:1', '2026-01-01T13:00:00Z', 'JUNTADA DE PETIÇÃO');
        // Chave antiga: mesmo texto e horário, um a um. A segunda cópia é outro evento.
        $content = $this->stored('legacy:seq-2', '2026-01-02T13:00:00Z', 'CONCLUSOS');
        $contentCopy = $this->stored('TJPR:PROJUDI:2', '2026-01-02T13:00:00Z', 'CONCLUSOS');
        $other = $this->stored('TJPR:PROJUDI:3', '2026-01-02T13:00:00Z', 'CONCLUSOS');
        // Legado que a coleta já confirmou com outra chave: o evento igual é novo, não repetido.
        $confirmed = $this->stored('legacy:seq-4', '2026-01-04T13:00:00Z', 'DESPACHO', ['sourceKeys' => ['TJPR:PROJUDI:4']]);
        $distinct = $this->stored('TJPR:PROJUDI:5', '2026-01-04T13:00:00Z', 'DESPACHO');
        // Só a cópia está num aviso: ela fica. Com uso nas duas, nenhuma sai.
        $alerted = $this->stored('legacy:TJPR:PROJUDI:6', '2026-01-06T13:00:00Z', 'SENTENÇA');
        $alertedCopy = $this->stored('TJPR:PROJUDI:6', '2026-01-06T13:00:00Z', 'SENTENÇA');
        $shared = $this->stored('legacy:TJPR:PROJUDI:7', '2026-01-07T13:00:00Z', 'TRÂNSITO', [], true);
        $sharedCopy = $this->stored('TJPR:PROJUDI:7', '2026-01-07T13:00:00Z', 'TRÂNSITO');
        Alert::admin()->create(['tenantId' => $this->tenantId, 'userId' => $owner['user']->id, 'category' => 'MOVEMENT', 'title' => 'Novos andamentos', 'movementMatterId' => $this->matter->id, 'movementIds' => [$alertedCopy, $sharedCopy]]);
        $all = $this->ids();

        $this->artisan('orvya:limpar-andamentos-repetidos', ['--escritorio' => $this->tenantId])
            ->expectsTable(['Escritório', 'Processos', 'Pares repetidos', 'A remover', 'Mantidos por uso nas duas linhas'], [[$this->tenantId, 1, 4, 3, 1], ['Total', 1, 4, 3, 1]])
            ->expectsOutputToContain('Simulação: nada foi removido.')->assertExitCode(0);
        $this->artisan('orvya:limpar-andamentos-repetidos', ['--escritorio' => $this->tenantId, '--executar' => true])->assertExitCode(1);
        $this->assertEqualsCanonicalizing($all, $this->ids());

        $clean = fn () => $this->artisan('orvya:limpar-andamentos-repetidos', ['--escritorio' => $this->tenantId, '--executar' => true, '--confirmar' => 'LIMPAR']);
        $clean()->assertExitCode(0);
        $this->assertEqualsCanonicalizing([$sameKey, $content, $other, $confirmed, $distinct, $alertedCopy, $shared, $sharedCopy], $this->ids());
        $this->assertStringContainsString('JUNTADA DE PETIÇÃO', Movement::admin()->find($sameKey)->contentHtml);

        // A coleta seguinte reconhece o que ficou: nada volta a ser gravado, e uma nova limpeza não acha mais nada além do par em uso.
        $moves = array_map(static fn (array $m) => ['sourceKey' => "TJPR:PROJUDI:$m[0]", 'occurredAt' => "2026-01-0$m[1]T13:00:00Z", 'text' => $m[2], 'source' => 'TJPR_PROJUDI', 'provisional' => false],
            [[1, 1, 'JUNTADA DE PETIÇÃO'], [2, 2, 'CONCLUSOS'], [3, 2, 'CONCLUSOS'], [4, 4, 'DESPACHO'], [5, 4, 'DESPACHO'], [6, 6, 'SENTENÇA'], [7, 7, 'TRÂNSITO']]);
        $this->assertSame([], Ctx::runAsTenant($this->tenantId, fn () => Db::tx(fn () => AutomaticMovements::persistCourtMovements($this->tenantId, $this->matter->id, $moves))));
        $this->artisan('orvya:limpar-andamentos-repetidos', ['--escritorio' => $this->tenantId])
            ->expectsTable(['Escritório', 'Processos', 'Pares repetidos', 'A remover', 'Mantidos por uso nas duas linhas'], [[$this->tenantId, 1, 1, 0, 1], ['Total', 1, 1, 0, 1]])->assertExitCode(0);
    }
}
