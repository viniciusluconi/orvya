<?php

namespace Tests\Feature\Revisao;

use App\Core\Database\DatabaseControl;
use App\Core\Services\EventsService;
use App\Core\Support\Crypto;
use App\Models\Session;
use Illuminate\Support\Carbon;
use Symfony\Component\Process\Process;
use Tests\PortaLivre;
use Tests\TestCase;

/**
 * Item 4c da revisão: streams de tempo real durante a manutenção de banco. Como no original, nenhum evento é entregue
 * e o stream fecha com `retry`; a abertura nesse período recebe 200 só com o `retry` (um 503 faria o EventSource
 * desistir de vez) e, terminada a manutenção, a reconexão volta a funcionar. As rotas internas do relay recebem o 503
 * do middleware; o que o relay faz com ele é testado em `services/realtime/test.mjs`.
 *
 * Diretório de controle próprio, como o `DatabaseAdminTest`: a barreira não afeta as outras suítes.
 */
class RealtimeManutencaoTest extends TestCase
{
    private const TOKEN = 'token-interno-de-teste';

    private string $dir;

    private ?Process $server = null;

    private int $port = 0;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().'/orvya-control-'.self::uid();
        config(['orvya.database_control_dir' => $this->dir, 'orvya.realtime_token' => self::TOKEN]);
    }

    protected function tearDown(): void
    {
        $this->server?->stop(0);
        foreach (glob($this->dir.'/{,.}*', GLOB_BRACE) ?: [] as $file) {
            if (is_file($file)) {
                @unlink($file);
            }
        }
        @rmdir($this->dir);
        parent::tearDown();
    }

    private function maintenance(bool $on): void
    {
        DatabaseControl::update(function (array &$s) use ($on) {
            if ($on) {
                $s['operation'] = ['id' => 'stream-test', 'targetId' => 'target', 'targetName' => 'Teste', 'mode' => 'SWITCH', 'status' => 'COPYING', 'maintenance' => true, 'message' => 'Teste dos streams', 'startedAt' => gmdate('c')];
            } else {
                unset($s['operation']);
            }
        });
    }

    public function test_rotas_internas_do_relay_recebem_o_503_da_manutencao(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $identity = $c->get('/events/authorize', ['X-Realtime-Token' => self::TOKEN])->assertOk()->json();
        $check = fn () => $this->call('POST', '/api/v1/internal/realtime/check', [], [], [], ['HTTP_ACCEPT' => 'application/json', 'CONTENT_TYPE' => 'application/json', 'HTTP_X_REALTIME_TOKEN' => self::TOKEN], json_encode(['sessionId' => $identity['sessionId'], 'userId' => $identity['userId'], 'tenantId' => $identity['tenantId']]));

        $this->maintenance(true);
        foreach ([$c->get('/events/authorize', ['X-Realtime-Token' => self::TOKEN]), $check()] as $blocked) {
            $blocked->assertStatus(503);
            $this->assertSame('DATABASE_MAINTENANCE', $blocked->json('error.code'));
            $this->assertSame('10', $blocked->headers->get('Retry-After'));
        }

        $this->maintenance(false);
        $c->get('/events/authorize', ['X-Realtime-Token' => self::TOKEN])->assertOk();
        $check()->assertOk()->assertJson(['ok' => true]);
    }

    public function test_abertura_do_stream_durante_a_manutencao_responde_200_so_com_retry(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $this->maintenance(true);
        $r = $c->get('/events/stream');
        $r->assertStatus(200);
        $this->assertStringStartsWith('text/event-stream', (string) $r->headers->get('Content-Type'));
        $this->assertSame("retry: 10000\n\n", $r->getContent());

        // As demais rotas seguem com o 503 da manutenção.
        $this->assertSame(503, $c->get('/alerts')->status());
    }

    public function test_stream_aberto_fecha_com_retry_sem_entregar_eventos_e_reconecta_depois(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $token = Crypto::token(32);
        $now = Carbon::now();
        Session::admin()->create(['id' => Crypto::sha256($token), 'kind' => 'APP', 'userId' => $user->id, 'tenantId' => $tenant->id, 'expiresAt' => $now->copy()->addHours(12), 'absoluteExpiresAt' => $now->copy()->addDay()]);
        $this->maintenance(false);
        $this->startServer();
        $events = app(EventsService::class);

        $fp = $this->openStream($token);
        $buffer = '';
        $this->assertTrue($this->readUntil($fp, 'event: ready', 15, $buffer), $buffer);
        usleep(300000);
        $events->publish($user->id, 'synthetic', ['marker' => 'antes'], $tenant->id);
        $this->assertTrue($this->readUntil($fp, '"marker":"antes"', 4, $buffer), $buffer);

        $this->maintenance(true);
        stream_set_timeout($fp, 0, 200000);
        $deadline = microtime(true) + 12;
        while (! feof($fp) && microtime(true) < $deadline) {
            $events->publish($user->id, 'synthetic', ['marker' => 'durante'], $tenant->id);
            $chunk = fread($fp, 8192);
            if ($chunk !== false) {
                $buffer .= $chunk;
            }
        }
        fclose($fp);
        $this->assertStringNotContainsString('"marker":"durante"', $buffer, 'nenhum evento durante a manutenção');
        $this->assertStringEndsWith("retry: 10000\n\n", self::body($buffer), 'encerra pedindo reconexão');

        // A reconexão durante a manutenção recebe só o retry; depois dela, o stream volta.
        $fp = $this->openStream($token);
        $again = '';
        $this->readUntil($fp, "\r\n0\r\n\r\n", 6, $again);
        fclose($fp);
        $this->assertMatchesRegularExpression('#^HTTP/1\.[01] 200#', $again);
        $this->assertSame("retry: 10000\n\n", self::body($again));

        $this->maintenance(false);
        $fp = $this->openStream($token);
        $after = '';
        $this->assertTrue($this->readUntil($fp, 'event: ready', 15, $after), $after);
        usleep(300000);
        $events->publish($user->id, 'synthetic', ['marker' => 'depois'], $tenant->id);
        $this->assertTrue($this->readUntil($fp, '"marker":"depois"', 4, $after), $after);
        fclose($fp);
    }

    /** Corpo de uma resposta HTTP/1.1 em `chunked`, sem os tamanhos dos pedaços. */
    private static function body(string $raw): string
    {
        $body = substr($raw, (int) strpos($raw, "\r\n\r\n") + 4);
        $out = '';
        while (preg_match('/^([0-9a-f]+)\r\n/i', $body, $m)) {
            $size = hexdec($m[1]);
            if ($size === 0) {
                break;
            }
            $out .= substr($body, strlen($m[0]), $size);
            $body = substr($body, strlen($m[0]) + $size + 2);
        }

        return $out.$body;
    }

    private function startServer(): void
    {
        $this->port = PortaLivre::escolhe();
        $this->server = new Process(['php', '-S', "127.0.0.1:{$this->port}", '-t', 'public', 'public/index.php'], base_path(), [
            'APP_ENV' => 'testing', 'APP_DEBUG' => 'true', 'DB_DATABASE' => 'orvya_test', 'REDIS_DB' => '15', 'REDIS_CACHE_DB' => '14', 'REDIS_PREFIX' => 'orvya_test:',
            'S3_BUCKET' => 'orvya-test-files', 'CACHE_STORE' => 'array', 'QUEUE_CONNECTION' => 'redis', 'LOG_LEVEL' => 'error',
            'DATABASE_CONTROL_DIR' => $this->dir,
        ]);
        $this->server->setTimeout(null);
        $this->server->start();
        $deadline = microtime(true) + 15;
        do {
            $socket = @fsockopen('127.0.0.1', $this->port, $errno, $error, 0.2);
            if ($socket) {
                fclose($socket);

                return;
            }
            usleep(100000);
        } while (microtime(true) < $deadline);
        $this->fail('Servidor de teste não iniciou: '.$this->server->getErrorOutput());
    }

    /** @return resource */
    private function openStream(string $token)
    {
        $fp = fsockopen('127.0.0.1', $this->port, $errno, $error, 5);
        $this->assertNotFalse($fp, $error);
        fwrite($fp, "GET /api/v1/events/stream HTTP/1.1\r\nHost: localhost\r\nAccept: text/event-stream\r\nCookie: orvya_sid=$token\r\nConnection: close\r\n\r\n");
        stream_set_timeout($fp, 1);

        return $fp;
    }

    /** @param resource $fp */
    private function readUntil($fp, string $needle, float $seconds, string &$buffer): bool
    {
        $deadline = microtime(true) + $seconds;
        while (microtime(true) < $deadline) {
            $chunk = fread($fp, 8192);
            if ($chunk !== false && $chunk !== '') {
                $buffer .= $chunk;
                if (str_contains($buffer, $needle)) {
                    return true;
                }
            } elseif (feof($fp)) {
                return str_contains($buffer, $needle);
            }
        }

        return str_contains($buffer, $needle);
    }
}
