<?php

namespace Tests\Feature;

use App\Core\Services\EventsService;
use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\Session;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Alerts\AlertsService;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Process\Process;
use Tests\ApiClient;
use Tests\PortaLivre;
use Tests\TestCase;

/** SSE de /events/stream com um servidor HTTP real, como o teste original com http.get. */
class AlertsStreamTest extends TestCase
{
    use ActivitiesHelpers;

    private ?Process $server = null;

    private int $port = 0;

    protected function tearDown(): void
    {
        $this->server?->stop(0);
        parent::tearDown();
    }

    private function startServer(): void
    {
        $this->port = PortaLivre::escolhe();
        $this->server = new Process(['php', '-S', "127.0.0.1:{$this->port}", '-t', 'public', 'public/index.php'], base_path(), [
            'APP_ENV' => 'testing', 'APP_DEBUG' => 'true', 'DB_DATABASE' => 'orvya_test', 'REDIS_DB' => '15', 'REDIS_CACHE_DB' => '14', 'REDIS_PREFIX' => 'orvya_test:',
            'S3_BUCKET' => 'orvya-test-files', 'CACHE_STORE' => 'array', 'QUEUE_CONNECTION' => 'redis', 'LOG_LEVEL' => 'error',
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

    /** Sessão com o mesmo cookie opaco do login, devolvendo o token para o cabeçalho Cookie. */
    private function sessionToken(string $userId, string $tenantId): string
    {
        $token = Crypto::token(32);
        $now = Carbon::now();
        Session::admin()->create(['id' => Crypto::sha256($token), 'kind' => 'APP', 'userId' => $userId, 'tenantId' => $tenantId, 'expiresAt' => $now->copy()->addHours(12), 'absoluteExpiresAt' => $now->copy()->addDay()]);

        return $token;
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

    public function test_sse_entrega_alert_created_em_tempo_real_e_libera_o_processo_quando_o_cliente_sai(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $token = $this->sessionToken($user->id, $tenant->id);
        $this->startServer();
        $fp = $this->openStream($token);
        $buffer = '';
        $this->assertTrue($this->readUntil($fp, 'event: ready', 15, $buffer), $buffer);
        $this->assertStringContainsString('retry: 5000', $buffer);
        $this->assertMatchesRegularExpression('/Content-Type: text\/event-stream; charset=utf-8/i', $buffer);
        $this->assertMatchesRegularExpression('/X-Accel-Buffering: no/i', $buffer);
        usleep(300000);
        app(AlertsService::class)->notify($user->id, ['tenantId' => $tenant->id, 'category' => 'CALENDAR', 'title' => 'Ao vivo']);
        $this->assertTrue($this->readUntil($fp, 'alert.created', 12, $buffer), $buffer);
        $this->assertStringContainsString('event: alert.created', $buffer);
        $this->assertStringContainsString('"title":"Ao vivo"', $buffer);
        fclose($fp);

        // Sem outro cliente no servidor de um único processo: a nova requisição só é atendida quando o SSE termina.
        $deadline = microtime(true) + 20;
        $served = false;
        do {
            $probe = @fsockopen('127.0.0.1', $this->port, $errno, $error, 1);
            if ($probe) {
                stream_set_timeout($probe, 20);
                fwrite($probe, "GET /api/v1/auth/csrf HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
                $served = fread($probe, 64) !== '';
                fclose($probe);
            }
            if (! $served) {
                usleep(200000);
            }
        } while (! $served && microtime(true) < $deadline);
        $this->assertTrue($served, 'O processo seguiu ocupado depois de o cliente desconectar.');
    }

    /** @return array<string, array{string}> */
    public static function revocations(): array
    {
        return ['troca de escritório' => ['switch'], 'vínculo inativo' => ['membership'], 'sessão revogada' => ['session'], 'usuário inativo' => ['user'], 'escritório excluído' => ['tenant']];
    }

    #[DataProvider('revocations')]
    public function test_sse_encerra_antes_de_entregar_novos_eventos(string $change): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['tenant' => $other] = $this->createTenantWithOwner();
        Membership::admin()->create(['tenantId' => $other->id, 'userId' => $user->id, 'profile' => 'COORDINATOR', 'isAdmin' => true, 'status' => 'ACTIVE']);
        $token = $this->sessionToken($user->id, $tenant->id);
        $this->startServer();
        $fp = $this->openStream($token);
        $buffer = '';
        $this->assertTrue($this->readUntil($fp, 'event: ready', 15, $buffer), $buffer);
        usleep(300000);
        $events = app(EventsService::class);
        $events->publish($user->id, 'synthetic', ['marker' => 'before-revoke'], $tenant->id);
        $this->assertTrue($this->readUntil($fp, 'before-revoke', 4, $buffer), $buffer);

        match ($change) {
            'switch' => (new ApiClient($this, $token, $user->id, $tenant->id))->post('/auth/switch-tenant', ['tenantId' => $other->id])->assertStatus(204),
            'membership' => Membership::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->update(['status' => 'INACTIVE']),
            'session' => Session::admin()->where('id', Crypto::sha256($token))->update(['revokedAt' => Carbon::now()]),
            'user' => User::admin()->where('id', $user->id)->update(['isActive' => false]),
            'tenant' => Tenant::admin()->where('id', $tenant->id)->update(['deletedAt' => Carbon::now()]),
        };

        // Repete a publicação: uma mensagem que caia entre duas assinaturas não reabriria a verificação.
        stream_set_timeout($fp, 0, 200000);
        $deadline = microtime(true) + 15;
        while (! feof($fp) && microtime(true) < $deadline) {
            $events->publish($user->id, 'synthetic', ['marker' => 'after-revoke-secret'], $tenant->id);
            $chunk = fread($fp, 8192);
            if ($chunk !== false) {
                $buffer .= $chunk;
            }
        }
        $this->assertTrue(feof($fp), 'O stream deveria ter sido encerrado.');
        $this->assertStringNotContainsString('after-revoke-secret', $buffer);
        fclose($fp);
    }

    public function test_eventos_sao_separados_por_escritorio_mesmo_para_o_mesmo_usuario(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['tenant' => $other] = $this->createTenantWithOwner();
        Membership::admin()->create(['tenantId' => $other->id, 'userId' => $user->id, 'profile' => 'COORDINATOR', 'isAdmin' => true, 'status' => 'ACTIVE']);
        $this->startServer();
        $fp = $this->openStream($this->sessionToken($user->id, $tenant->id));
        $buffer = '';
        $this->assertTrue($this->readUntil($fp, 'event: ready', 15, $buffer), $buffer);
        usleep(300000);
        $events = app(EventsService::class);
        $events->publish($user->id, 'synthetic', ['tenant' => 'B'], $other->id);
        $events->publish($user->id, 'synthetic', ['tenant' => 'A'], $tenant->id);
        $this->assertTrue($this->readUntil($fp, '"tenant":"A"', 4, $buffer), $buffer);
        $this->assertStringNotContainsString('"tenant":"B"', $buffer);
        fclose($fp);
    }

    public function test_sse_exige_sessao(): void
    {
        $this->call('GET', '/api/v1/events/stream', [], [], [], ['HTTP_ACCEPT' => 'application/json'])->assertStatus(401);
    }
}
