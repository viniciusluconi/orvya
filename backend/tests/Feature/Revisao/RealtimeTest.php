<?php

namespace Tests\Feature\Revisao;

use App\Core\Services\EventsService;
use App\Models\Session;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Rotas internas do relay de tempo real (services/realtime, REV-001). */
class RealtimeTest extends TestCase
{
    private const TOKEN = 'token-interno-de-teste';

    protected function setUp(): void
    {
        parent::setUp();
        config(['orvya.realtime_token' => self::TOKEN]);
    }

    public function test_authorize_exige_o_token_e_devolve_a_identidade_e_o_canal(): void
    {
        ['client' => $c, 'user' => $u, 'tenant' => $t] = $this->createTenantWithOwner();
        $c->get('/events/authorize')->assertStatus(404);
        $c->get('/events/authorize', ['X-Realtime-Token' => 'outro'])->assertStatus(404);

        $r = $c->get('/events/authorize', ['X-Realtime-Token' => self::TOKEN]);
        $r->assertOk();
        $this->assertSame($u->id, $r->json('userId'));
        $this->assertSame($t->id, $r->json('tenantId'));
        $this->assertSame(EventsService::channel($t->id, $u->id), $r->json('channel'));
        $this->assertNotEmpty($r->json('sessionId'));
    }

    public function test_authorize_passa_pelo_guard_como_a_abertura_do_stream(): void
    {
        ['tenant' => $t] = $this->createTenantWithOwner();
        $this->call('GET', '/api/v1/events/authorize', [], [], [], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_REALTIME_TOKEN' => self::TOKEN])->assertStatus(401);
        $portal = $this->addMember($t->id, 'COLLABORATOR');
        Session::admin()->where('userId', $portal['user']->id)->update(['kind' => 'PORTAL']);
        $this->assertContains($portal['client']->get('/events/authorize', ['X-Realtime-Token' => self::TOKEN])->getStatusCode(), [401, 403, 404]);
    }

    public function test_check_repete_o_can_stream_sem_passar_pelo_guard(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $identity = $c->get('/events/authorize', ['X-Realtime-Token' => self::TOKEN])->json();
        $body = ['sessionId' => $identity['sessionId'], 'userId' => $identity['userId'], 'tenantId' => $identity['tenantId']];
        $check = fn (array $headers = ['X-Realtime-Token' => self::TOKEN]) => $this->call('POST', '/api/v1/internal/realtime/check', [], [], [], ['HTTP_ACCEPT' => 'application/json', 'CONTENT_TYPE' => 'application/json'] + collect($headers)->mapWithKeys(fn ($v, $k) => ['HTTP_'.strtoupper(str_replace('-', '_', $k)) => $v])->all(), json_encode($body));

        $check([])->assertStatus(404);
        $check()->assertOk()->assertJson(['ok' => true]);
        $before = Session::admin()->findOrFail($identity['sessionId'])->expiresAt;
        $check()->assertOk();
        // Não renova a sessão: uma aba aberta não mantém viva uma sessão ociosa.
        $this->assertEquals($before, Session::admin()->findOrFail($identity['sessionId'])->expiresAt);

        Session::admin()->where('id', $identity['sessionId'])->update(['revokedAt' => Carbon::now()]);
        $check()->assertOk()->assertJson(['ok' => false]);
    }
}
