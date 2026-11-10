<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\Publication;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Transições atômicas das publicações, com requisições HTTP reais e transações do Postgres; só a ordem é controlada
 * (publications-concurrency.api.test.ts).
 */
class PublicationsConcurrencyTest extends TestCase
{
    use DocumentsHttpHarness;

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

    /** @return array<string, mixed> */
    private function fixture(bool $rejected = false): array
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $userId = $owner['user']->id;
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Concorrência '.self::uid(), 'responsibleId' => $userId, 'createdById' => $userId, 'lastMovementAt' => Carbon::parse('2026-10-28T12:00:00Z')]);
        $publication = Publication::admin()->create(['tenantId' => $tenantId, 'source' => 'IMPORT', 'status' => $rejected ? 'REJECTED' : 'RECEIVED', 'publishedAt' => Carbon::parse('2026-10-22T12:00:00Z'), 'content' => 'Publicação sintética '.self::uid()]);

        return $owner + ['matter' => $matter, 'publication' => $publication];
    }

    private function hold(string $publicationId): void
    {
        $this->holdRows('SELECT id FROM "Publication" WHERE id = ? FOR UPDATE', [$publicationId]);
    }

    public function test_so_uma_de_duas_atribuicoes_simultaneas_passa_e_grava_um_andamento_e_uma_auditoria(): void
    {
        $f = $this->fixture();
        $id = $f['publication']->id;
        $this->hold($id);
        $responses = $this->runBlocked([
            $this->curlJson($f['client'], 'POST', "/publications/$id/assign", ['matterId' => $f['matter']->id]),
            $this->curlJson($f['client'], 'POST', "/publications/$id/assign", ['matterId' => $f['matter']->id]),
        ]);
        $statuses = array_column($responses, 'status');
        sort($statuses);
        $this->assertSame([200, 409], $statuses);
        $this->assertSame(1, Movement::admin()->where('matterId', $f['matter']->id)->where('source', 'PUBLICATION')->count());
        $this->assertSame(1, AuditLog::admin()->where('entityId', $id)->where('action', 'publication.assign')->count());
        $current = $f['client']->get("/publications/$id");
        $this->assertSame(['ASSIGNED', $f['matter']->id], [$current->json('status'), $current->json('matterId')]);
        // O andamento da publicação é anterior ao último do processo: a data do processo não recua.
        $this->assertSame('2026-10-28T12:00:00.000Z', Matter::admin()->find($f['matter']->id)->lastMovementAt->format('Y-m-d\TH:i:s.v\Z'));
    }

    public static function outdated(): array
    {
        return [['discard', 409], ['restore', 422]];
    }

    #[DataProvider('outdated')]
    public function test_descarte_ou_restauracao_desatualizados_nao_sobrescrevem_a_atribuicao(string $action, int $expected): void
    {
        $f = $this->fixture($action === 'restore');
        $id = $f['publication']->id;
        $this->hold($id);
        [$assigned, $late] = $this->runBlocked([
            $this->curlJson($f['client'], 'POST', "/publications/$id/assign", ['matterId' => $f['matter']->id]),
            $this->curlJson($f['client'], 'POST', "/publications/$id/$action"),
        ]);
        $this->assertSame(200, $assigned['status']);
        $this->assertSame($expected, $late['status']);
        $this->assertSame(1, Movement::admin()->where('matterId', $f['matter']->id)->where('source', 'PUBLICATION')->count());
        $this->assertSame(0, AuditLog::admin()->where('entityId', $id)->where('action', "publication.$action")->count());
        $current = $f['client']->get("/publications/$id");
        $this->assertSame(['ASSIGNED', $f['matter']->id], [$current->json('status'), $current->json('matterId')]);
    }
}
