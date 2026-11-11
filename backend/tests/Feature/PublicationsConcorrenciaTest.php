<?php

namespace Tests\Feature;

use App\Models\PublicationSearch;
use App\Models\Tenant;
use Tests\TestCase;

/** Limite de nomes de publicação disputado por processos de verdade (cadastro e ativação simultâneos). */
class PublicationsConcorrenciaTest extends TestCase
{
    use ConcorrenciaReal;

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

    private static function searchBody(string $userId, string $name = 'Ana Ribeiro Prado'): array
    {
        return ['personKind' => 'PF', 'name' => $name, 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP', 'scope' => 'ALL', 'recipientIds' => [$userId]];
    }

    private function owner(int $names): array
    {
        $owner = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $owner['tenant']->id)->update(['customLimits' => json_encode(['publicationNames' => ['value' => $names]])]);

        return $owner;
    }

    public function test_cadastros_simultaneos_no_limite_de_nomes_nao_ultrapassam(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->owner(1);
        // O teste segura a trava do escritório: os dois cadastros param nela, antes de conferir o limite.
        $this->holdAdvisory($tenant->id.':publication-names');
        $this->fire($this->request($client, 'POST', '/publication-searches', self::searchBody($user->id, 'Ana Ribeiro Prado')), lockType: 'advisory');
        $this->fire($this->request($client, 'POST', '/publication-searches', self::searchBody($user->id, 'Bruno Costa Lima')), lockType: 'advisory');
        $this->release();
        $responses = $this->finish();
        $this->assertSame([201, 402], self::statuses($responses), json_encode($responses));
        $refused = array_values(array_filter($responses, static fn ($r) => $r['status'] === 402))[0];
        $this->assertSame('PLAN_LIMIT_REACHED', $refused['body']['error']['code']);
        $this->assertSame(1, PublicationSearch::admin()->where('tenantId', $tenant->id)->where('isActive', true)->count());
    }

    public function test_ativacoes_simultaneas_de_pesquisas_inativas_nao_ultrapassam(): void
    {
        ['client' => $client, 'tenant' => $tenant, 'user' => $user] = $this->owner(1);
        $ids = [];
        foreach (['Ana Ribeiro Prado', 'Bruno Costa Lima'] as $name) {
            $created = $client->post('/publication-searches', ['isActive' => false] + self::searchBody($user->id, $name));
            $created->assertStatus(201);
            $ids[$name] = $created->json('id');
        }
        $this->holdAdvisory($tenant->id.':publication-names');
        foreach ($ids as $name => $id) {
            $this->fire($this->request($client, 'PUT', "/publication-searches/$id", ['isActive' => true] + self::searchBody($user->id, $name)), lockType: 'advisory');
        }
        $this->release();
        $responses = $this->finish();
        $this->assertSame([200, 402], self::statuses($responses), json_encode($responses));
        $this->assertSame(1, PublicationSearch::admin()->where('tenantId', $tenant->id)->where('isActive', true)->count());
    }
}
