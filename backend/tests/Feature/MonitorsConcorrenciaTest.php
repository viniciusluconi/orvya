<?php

namespace Tests\Feature;

use App\Core\Shared\Validators;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\ProcessMonitoring;
use App\Models\Tenant;
use Tests\TestCase;

/** Importação e ativação de monitoramento disputadas por processos de verdade (monitoring-quota e monitors .api.test.ts). */
class MonitorsConcorrenciaTest extends TestCase
{
    use ConcorrenciaReal;

    private const HISTORY = ['source' => 'TEST', 'sourceKey' => 'history', 'occurredAt' => '2025-01-02T12:00:00Z', 'text' => 'Distribuição'];

    protected function setUp(): void
    {
        parent::setUp();
        $this->startServer();
    }

    protected function tearDown(): void
    {
        $this->stopServer();
        parent::tearDown();
    }

    private static function cnj(): string
    {
        $n = (string) random_int(1000000, 9999999);

        return $n.Validators::cnjCheckDigits($n, '2024', '8', '26', '0001').'20248260001';
    }

    private function owner(int $quota): array
    {
        $owner = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $owner['tenant']->id)->update(['customLimits' => json_encode(['monitoredLawsuits' => ['value' => $quota]])]);

        return $owner;
    }

    public function test_importacoes_simultaneas_do_mesmo_resultado_criam_um_processo(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->owner(10);
        $cnj = self::cnj();
        $item = ['cnjNumber' => $cnj, 'courtCode' => 'TJPR', 'instance' => 'FIRST', 'title' => "Processo $cnj", 'actionType' => 'Comum', 'courtBranch' => '1ª Vara', 'courtForum' => '', 'subject' => 'Cobrança', 'claimValue' => '', 'distributedAt' => '2025-01-10', 'parties' => [], 'provenance' => ['source' => 'ODJUD', 'complete' => true], 'movements' => [self::HISTORY]];
        $id = LawsuitMonitor::admin()->create(['tenantId' => $tenant->id, 'mode' => 'OAB_BATCH', 'oabNumber' => '12345', 'oabUf' => 'PR', 'status' => 'FOUND', 'creditsUsed' => 0, 'result' => [$item], 'createdById' => $user->id])->id;
        // O teste segura a busca. A primeira importação pega a trava consultiva do número e para no FOR UPDATE
        // da busca; a segunda espera a trava consultiva da primeira.
        $this->hold('SELECT id FROM "LawsuitMonitor" WHERE id = ? FOR UPDATE', [$id]);
        $import = fn () => $this->request($client, 'POST', "/lawsuit-monitors/$id/import", ['resultIndex' => 0]);
        $first = $this->fire($import(), lockType: 'transactionid');
        $this->fire($import(), blockedBy: $first, lockType: 'advisory');
        $this->release();
        $responses = $this->finish();
        $this->assertSame([200, 409], self::statuses($responses), json_encode($responses));
        $refused = array_values(array_filter($responses, static fn ($r) => $r['status'] === 409))[0];
        $this->assertSame('MONITOR_ALREADY_IMPORTED', $refused['body']['error']['code']);
        $matters = Matter::admin()->where('tenantId', $tenant->id)->where('cnjNumber', $cnj)->whereNull('deletedAt')->get();
        $this->assertCount(1, $matters);
        $this->assertSame($matters[0]->id, LawsuitMonitor::admin()->findOrFail($id)->result[0]['importedMatterId']);
    }

    public function test_importacoes_simultaneas_de_resultados_diferentes_da_mesma_busca_ficam_marcadas(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->owner(10);
        $cnjs = [self::cnj(), self::cnj()];
        $items = array_map(static fn (string $cnj) => ['cnjNumber' => $cnj, 'courtCode' => 'TJPR', 'instance' => 'FIRST', 'title' => "Processo $cnj", 'actionType' => 'Comum', 'courtBranch' => '1ª Vara', 'courtForum' => '', 'subject' => 'Cobrança', 'claimValue' => '', 'distributedAt' => '2025-01-10', 'parties' => [], 'provenance' => ['source' => 'ODJUD', 'complete' => true], 'movements' => [self::HISTORY]], $cnjs);
        $id = LawsuitMonitor::admin()->create(['tenantId' => $tenant->id, 'mode' => 'OAB_BATCH', 'oabNumber' => '12345', 'oabUf' => 'PR', 'status' => 'FOUND', 'creditsUsed' => 0, 'result' => $items, 'createdById' => $user->id])->id;
        // Números diferentes não disputam a trava do número: quem serializa a regravação do JSON de resultados
        // é o FOR UPDATE da busca, que as duas esperam.
        $this->hold('SELECT id FROM "LawsuitMonitor" WHERE id = ? FOR UPDATE', [$id]);
        foreach ([0, 1] as $index) {
            $this->fire($this->request($client, 'POST', "/lawsuit-monitors/$id/import", ['resultIndex' => $index]));
        }
        $this->release();
        $this->assertSame([200, 200], self::statuses($this->finish()));
        $saved = LawsuitMonitor::admin()->findOrFail($id);
        foreach ([0, 1] as $index) {
            $this->assertNotEmpty($saved->result[$index]['importedMatterId'] ?? null, "Resultado $index perdeu a marca de importado.");
        }
        $this->assertSame('LINKED', $saved->status);
    }

    public function test_ativacoes_simultaneas_no_limite_da_cota_nao_ultrapassam(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->owner(1);
        $matters = [];
        foreach ([0, 1] as $i) {
            $matters[] = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => "Processo $i", 'cnjNumber' => self::cnj(), 'responsibleId' => $user->id, 'createdById' => $user->id]);
        }
        // O teste segura o primeiro processo. A primeira ativação pega a trava da cota e para na FK do alvo
        // (FOR KEY SHARE no processo); a segunda espera a trava da cota da primeira.
        $this->hold('SELECT id FROM "Matter" WHERE id = ? FOR UPDATE', [$matters[0]->id]);
        $first = $this->fire($this->request($client, 'POST', "/matters/{$matters[0]->id}/monitor", []), lockType: 'transactionid');
        $this->fire($this->request($client, 'POST', "/matters/{$matters[1]->id}/monitor", []), blockedBy: $first, lockType: 'advisory');
        $this->release();
        [$a, $b] = $this->finish();
        $this->assertSame(200, $a['status'], json_encode($a['body']));
        $this->assertSame(402, $b['status'], json_encode($b['body']));
        $this->assertSame('PLAN_LIMIT_REACHED', $b['body']['error']['code']);
        $this->assertSame(1, ProcessMonitoring::admin()->where('tenantId', $tenant->id)->where('requested', true)->count());
        $this->assertSame([true, false], [Matter::admin()->findOrFail($matters[0]->id)->isMonitored, Matter::admin()->findOrFail($matters[1]->id)->isMonitored]);
    }
}
