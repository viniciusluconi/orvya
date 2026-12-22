<?php

namespace Tests\Feature;

use App\Modules\SearchApi\SearchApiService;
use Tests\TestCase;

/** A API pública só diz se as consultas estão cobertas; o detalhe por tribunal exige login e não nomeia a fonte. */
class CourtStatusTest extends TestCase
{
    private function fontes(array $estados, array $fontes): void
    {
        $status = ['at' => '2026-12-18T00:00:00Z', 'overall' => in_array('DOWN', $estados, true) ? 'DOWN' : 'OPERATIONAL',
            'groups' => [['key' => 'STATE', 'items' => array_map(fn ($n, $s) => ['name' => $n, 'state' => $s, 'history' => []], array_keys($estados), $estados)]]];
        $coverage = ['summary' => ['courts' => count($fontes), 'direct' => 1, 'jusbr' => 1],
            'groups' => [['key' => 'STATE', 'courts' => array_map(fn ($n, $f) => ['acronym' => $n, 'systems' => ['eproc'], 'source' => $f], array_keys($fontes), $fontes)]]];
        $this->partialMock(SearchApiService::class, function ($m) use ($status, $coverage) {
            $m->shouldReceive('publicStatus')->andReturn($status);
            $m->shouldReceive('publicCoverage')->andReturn($coverage);
        });
    }

    private function publico()
    {
        return $this->call('GET', '/api/v1/public/status', [], [], [], ['HTTP_ACCEPT' => 'application/json']);
    }

    public function test_status_publico_sem_tribunais_nem_fontes(): void
    {
        $this->fontes(['TJPR' => 'DOWN', 'TJSE' => 'OPERATIONAL'], ['TJPR' => 'DIRECT', 'TJSE' => 'JUSBR']);
        $r = $this->publico()->assertOk()->assertExactJson(['at' => '2026-12-18T00:00:00Z', 'overall' => 'OPERATIONAL']);
        $this->assertStringNotContainsString('TJPR', $r->getContent());
        $this->assertStringNotContainsString('JUSBR', $r->getContent());
        $this->call('GET', '/api/v1/public/coverage', [], [], [], ['HTTP_ACCEPT' => 'application/json'])->assertNotFound();
    }

    public function test_status_publico_down_quando_algum_tribunal_fica_sem_caminho(): void
    {
        $this->fontes(['TJPR' => 'DOWN', 'TJSE' => 'DOWN'], ['TJPR' => 'DIRECT', 'TJSE' => 'JUSBR']);
        $this->publico()->assertOk()->assertJsonPath('overall', 'DOWN');
    }

    public function test_detalhe_exige_login_e_nao_nomeia_a_fonte(): void
    {
        $this->fontes(['TJPR' => 'OPERATIONAL'], ['TJPR' => 'DIRECT', 'TJSE' => 'JUSBR']);
        $this->call('GET', '/api/v1/court-status', [], [], [], ['HTTP_ACCEPT' => 'application/json'])->assertUnauthorized();
        $this->call('GET', '/api/v1/court-status/coverage', [], [], [], ['HTTP_ACCEPT' => 'application/json'])->assertUnauthorized();
        ['client' => $client] = $this->createTenantWithOwner();
        $this->assertSame('TJPR', $client->get('/court-status')->json('groups.0.items.0.name'));
        $coverage = $client->get('/court-status/coverage');
        $this->assertSame(200, $coverage->status());
        $this->assertSame(['courts' => 2], $coverage->json('summary'));
        $this->assertArrayNotHasKey('source', $coverage->json('groups.0.courts.0'));
    }
}
