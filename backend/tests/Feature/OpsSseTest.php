<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Models\Server;
use App\Models\Session;
use App\Modules\Ops\Sse;
use GuzzleHttp\Psr7\Utils;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Porte de sse.test.ts e do limite de streams de ops.api.test.ts. */
class OpsSseTest extends TestCase
{
    /** Agente que só termina quando cancelado: lê pedaços e nunca chega ao fim. */
    private function endless(): \Psr\Http\Message\StreamInterface
    {
        return new class implements \Psr\Http\Message\StreamInterface
        {
            use \GuzzleHttp\Psr7\StreamDecoratorTrait;

            public int $reads = 0;

            public bool $closed = false;

            public function __construct()
            {
                $this->stream = Utils::streamFor('');
            }

            public function read($length): string
            {
                $this->reads++;

                return "data: 1\n\n";
            }

            public function eof(): bool
            {
                return false;
            }

            public function close(): void
            {
                $this->closed = true;
            }
        };
    }

    public function test_limite_de_cinco_streams_e_liberacao(): void
    {
        $user = 'u-'.self::uid();
        $releases = array_map(static fn () => Sse::acquireStream($user), range(1, 5));
        try {
            Sse::acquireStream($user);
            $this->fail('deveria lançar');
        } catch (AppError $e) {
            $this->assertSame([429, 'TOO_MANY_STREAMS'], [$e->status, $e->errorCode]);
        }
        $releases[0]();
        $releases[0]();
        $last = Sse::acquireStream($user);
        $last();
        foreach ($releases as $r) {
            $r();
        }
    }

    public function test_encerra_quando_a_autorizacao_deixa_de_valer(): void
    {
        $body = $this->endless();
        $released = 0;
        $emitted = 0;
        $calls = 0;
        Sse::pump($body, static function () use (&$emitted) {
            $emitted++;
        }, static function () use (&$released) {
            $released++;
        }, static function () use (&$calls) {
            return ++$calls < 2;
        }, static fn () => false, 0);
        $this->assertSame(2, $calls);
        $this->assertSame(1, $released);
        $this->assertTrue($body->closed);
        $this->assertSame(1, $emitted);
    }

    public function test_encerra_quando_a_conferencia_falha(): void
    {
        $body = $this->endless();
        $released = 0;
        Sse::pump($body, static fn () => null, static function () use (&$released) {
            $released++;
        }, static function () {
            throw new \RuntimeException('banco indisponível');
        }, static fn () => false, 0);
        $this->assertSame(1, $released);
        $this->assertTrue($body->closed);
    }

    public function test_encerra_quando_o_cliente_desconecta(): void
    {
        $body = $this->endless();
        $released = 0;
        $n = 0;
        Sse::pump($body, static fn () => null, static function () use (&$released) {
            $released++;
        }, static fn () => true, static function () use (&$n) {
            return ++$n > 2;
        });
        $this->assertSame(1, $released);
        $this->assertSame(2, $body->reads);
    }

    private function server(): Server
    {
        return Server::admin()->create(['name' => 'S '.self::uid(), 'hostname' => 'h', 'agentUrl' => 'http://agent.test', 'agentKeyId' => 'k', 'agentSecretEnc' => \App\Core\Support\Crypto::encrypt(str_repeat('s', 40))]);
    }

    public function test_rota_repassa_o_stream_com_cabecalhos_sse_e_devolve_a_vaga(): void
    {
        $sa = $this->createSuperAdmin();
        $s = $this->server();
        // Uma resposta nova por chamada: o corpo de cada stream é consumido.
        Http::fake(['agent.test/*' => static fn () => Http::response("data: linha\n\n", 200, ['Content-Type' => 'text/event-stream'])]);
        foreach (range(1, 6) as $i) {
            $r = $sa['client']->get("/superadmin/ops/servers/{$s->id}/logs/stream?source=journal:app");
            $r->assertStatus(200);
            $this->assertStringContainsString('text/event-stream', $r->headers->get('Content-Type'));
            $this->assertSame('no', $r->headers->get('X-Accel-Buffering'));
            $this->assertStringContainsString('data: linha', $r->streamedContent());
        }
        Http::assertSent(static fn ($q) => str_contains($q->url(), '/v1/logs/stream?source=journal%3Aapp') && $q->hasHeader('X-Orvya-Signature'));
    }

    public function test_erro_do_agente_antes_do_stream(): void
    {
        $sa = $this->createSuperAdmin();
        $s = $this->server();
        Http::fake(['agent.test/*' => Http::response(['error' => ['code' => 'LOG_SOURCE_NOT_ALLOWED', 'message' => 'Fonte não permitida.']], 403)]);
        $r = $sa['client']->get("/superadmin/ops/servers/{$s->id}/docker/containers/abc/logs/stream");
        $r->assertStatus(403);
        $this->assertSame('LOG_SOURCE_NOT_ALLOWED', $r->json('error.code'));
    }

    public function test_revalidacao_usa_o_banco(): void
    {
        $sa = $this->createSuperAdmin();
        $session = Session::admin()->where('userId', $sa['user']->id)->first();
        $sessions = app(\App\Core\Services\SessionService::class);
        $this->assertTrue($sessions->canPlatformStream($session->id, $sa['user']->id, 'platform.ops.read', ['OPERATIONS']));
        Session::admin()->where('id', $session->id)->update(['revokedAt' => Carbon::now()]);
        $this->assertFalse($sessions->canPlatformStream($session->id, $sa['user']->id, 'platform.ops.read', ['OPERATIONS']));
    }

    public function test_download_de_log(): void
    {
        $sa = $this->createSuperAdmin();
        $s = $this->server();
        Http::fake(['agent.test/*' => Http::response('linha de log')]);
        $r = $sa['client']->get("/superadmin/ops/servers/{$s->id}/logs/download?source=journal:app");
        $r->assertStatus(200);
        $this->assertSame('linha de log', $r->getContent());
        $this->assertStringContainsString("filename*=UTF-8''orvya-log-journal_app-", $r->headers->get('Content-Disposition'));
    }
}
