<?php

namespace Tests\Feature;

use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\LoginChallenge;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\Session;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class LoginCodeTest extends TestCase
{
    use AcessoFixtures;

    /** @return array<string, mixed> */
    private function desafio(): array
    {
        $subject = $this->escritorio();
        $guest = AcessoAgent::guest($this);
        $sent = $guest->post('/auth/login/code', ['email' => $subject['email']]);
        $sent->assertOk();

        return $subject + ['guest' => $guest, 'token' => (string) $sent->json('token'), 'code' => $this->codigoEnviado($subject['email'], 'login-code')];
    }

    private function verificar(AcessoAgent $g, string $token, string $code, bool $remember = false): TestResponse
    {
        return $g->post('/auth/login/code/verify', ['token' => $token, 'code' => $code, 'remember' => $remember]);
    }

    /** @return array{0: string, 1: string} */
    private function linkEnviado(string $email): array
    {
        $this->assertSame(1, preg_match('/https?:\/\/[^\s]+#access=[^\s]+/', (string) $this->ultimoEmail($email, 'login-code')->payload['text'], $m));
        [$token, $secret] = explode('.', substr((string) parse_url($m[0], PHP_URL_FRAGMENT), strlen('access=')));

        return [$token, $secret];
    }

    public function test_envia_codigo_cria_cookie_persistente_registra_o_metodo_e_impede_reutilizacao(): void
    {
        $c = $this->desafio();
        $stored = LoginChallenge::admin()->where('email', $c['email'])->firstOrFail();
        $this->assertNotSame($c['code'], $stored->codeHash);
        $this->assertNotSame($c['token'], $stored->tokenHash);
        $this->assertLessThanOrEqual(600000, $stored->expiresAt->getTimestampMs() - $stored->createdAt->getTimestampMs());
        $entered = $this->verificar($c['guest'], $c['token'], $c['code'], true);
        $entered->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $sid = array_values(array_filter($entered->headers->getCookies(), static fn ($x) => $x->getName() === 'orvya_sid'))[0];
        $this->assertTrue($sid->isHttpOnly());
        $this->assertGreaterThan(0, $sid->getMaxAge());
        $c['guest']->get('/auth/me')->assertJsonPath('user.id', $c['user']->id);
        $this->assertSame(['method' => 'EMAIL_CODE'], AuditLog::admin()->where('entityId', $c['user']->id)->where('action', 'auth.login')->orderByDesc('createdAt')->first()->after);
        $this->verificar($c['guest'], $c['token'], $c['code'])->assertStatus(422);
    }

    public function test_conta_inexistente_ou_desativada_recebe_o_mesmo_formato_e_nao_gera_email(): void
    {
        $subject = $this->escritorio();
        User::admin()->where('id', $subject['user']->id)->update(['isActive' => false]);
        foreach (['missing-'.self::uid().'@teste.local', $subject['email']] as $email) {
            $guest = AcessoAgent::guest($this);
            $sent = $guest->post('/auth/login/code', ['email' => $email]);
            $sent->assertOk();
            $keys = array_keys($sent->json());
            sort($keys);
            $this->assertSame(['email', 'expiresAt', 'resendAt', 'token'], $keys);
            $this->assertSame(0, OutboundMessage::admin()->where('to', $email)->where('template', 'login-code')->count());
            $this->verificar($guest, $sent->json('token'), '123456')->assertStatus(422);
            $guest->post('/auth/login/code', ['email' => $email])->assertStatus(429);
        }
    }

    public function test_pre_registro_por_convite_nao_recebe_codigo(): void
    {
        $email = 'convite-'.self::uid().'@teste.local';
        User::admin()->create(['email' => $email, 'name' => 'Convidado', 'passwordHash' => '!invite:'.Crypto::token(24)]);
        $guest = AcessoAgent::guest($this);
        $guest->post('/auth/login/code', ['email' => $email])->assertOk();
        $this->assertSame(0, OutboundMessage::admin()->where('to', $email)->where('template', 'login-code')->count());
        $this->assertNull(LoginChallenge::admin()->where('email', $email)->value('userId'));
    }

    public function test_cinco_erros_esgotam_o_codigo_inclusive_com_o_codigo_certo(): void
    {
        $c = $this->desafio();
        $wrong = $c['code'] === '000000' ? '111111' : '000000';
        for ($i = 0; $i < 5; $i++) {
            $this->verificar($c['guest'], $c['token'], $wrong)->assertStatus(422);
        }
        $this->verificar($c['guest'], $c['token'], $c['code'])->assertStatus(422);
        $this->assertSame(5, LoginChallenge::admin()->where('email', $c['email'])->value('attempts'));
    }

    public function test_respeita_expiracao_e_invalida_o_desafio_anterior_ao_reenviar(): void
    {
        $c = $this->desafio();
        LoginChallenge::admin()->where('email', $c['email'])->update(['expiresAt' => Carbon::now()->subSecond()]);
        $this->verificar($c['guest'], $c['token'], $c['code'])->assertStatus(422);
        app(RateLimitService::class)->reset('login-code:cooldown:'.Crypto::sha256($c['email']));
        $resent = $c['guest']->post('/auth/login/code', ['email' => $c['email']]);
        $resent->assertOk();
        $this->assertNotSame($c['token'], $resent->json('token'));
        $this->verificar($c['guest'], $c['token'], $c['code'])->assertStatus(422);
        $this->verificar($c['guest'], $resent->json('token'), $this->codigoEnviado($c['email'], 'login-code'))->assertOk();
    }

    public static function revalidacoes(): array
    {
        return [['password'], ['email'], ['disabled'], ['membership']];
    }

    /** @dataProvider revalidacoes */
    #[DataProvider('revalidacoes')]
    public function test_revalida_antes_de_abrir_sessao(string $field): void
    {
        $c = $this->desafio();
        if ($field === 'password') {
            $nova = 'Senha-Nova-Segura-2026!';
            $c['agent']->put('/auth/password', ['currentPassword' => self::PASSWORD, 'newPassword' => $nova, 'confirm' => $nova])->assertStatus(204);
        } elseif ($field === 'email') {
            User::admin()->where('id', $c['user']->id)->update(['email' => 'changed-'.self::uid().'@teste.local']);
        } elseif ($field === 'disabled') {
            User::admin()->where('id', $c['user']->id)->update(['isActive' => false]);
        } else {
            Membership::admin()->where('userId', $c['user']->id)->update(['status' => 'INACTIVE']);
        }
        $this->verificar($c['guest'], $c['token'], $c['code'])->assertStatus($field === 'membership' ? 403 : 422);
    }

    public function test_mantem_os_destinos_do_portal_e_do_painel(): void
    {
        $portal = $this->escritorio();
        Membership::admin()->where('userId', $portal['user']->id)->update(['isCustomerPortal' => true]);
        $admin = $this->superAdmin();
        foreach ([[$portal, '/portal'], [$admin, '/superadmin']] as [$subject, $target]) {
            $guest = AcessoAgent::guest($this);
            $sent = $guest->post('/auth/login/code', ['email' => $subject['email']]);
            $this->verificar($guest, $sent->json('token'), $this->codigoEnviado($subject['email'], 'login-code'))->assertOk()->assertJsonPath('redirectTo', $target);
        }
    }

    public function test_link_e_codigo_concorrem_pelo_mesmo_acesso_de_uso_unico(): void
    {
        $c = $this->desafio();
        [$token, $secret] = $this->linkEnviado($c['email']);
        $this->assertSame($c['token'], $token);
        $this->assertNotSame($secret, LoginChallenge::admin()->where('email', $c['email'])->value('linkHash'));
        $c['guest']->post('/auth/login/link/verify', ['token' => $token, 'secret' => $secret])->assertOk();
        $this->verificar(AcessoAgent::guest($this), $c['token'], $c['code'])->assertStatus(422);
        $c['guest']->post('/auth/login/link/verify', ['token' => $token, 'secret' => $secret])->assertStatus(422);
        $this->assertSame(['method' => 'EMAIL_LINK'], AuditLog::admin()->where('entityId', $c['user']->id)->where('action', 'auth.login')->orderByDesc('createdAt')->first()->after);
    }

    public function test_link_nao_funciona_apos_expirar_ou_trocar_a_senha(): void
    {
        foreach (['expired', 'password'] as $change) {
            $subject = $this->desafio();
            [$token, $secret] = $this->linkEnviado($subject['email']);
            if ($change === 'expired') {
                LoginChallenge::admin()->where('email', $subject['email'])->update(['expiresAt' => Carbon::now()->subSecond()]);
            } else {
                User::admin()->where('id', $subject['user']->id)->update(['passwordChangedAt' => Carbon::now()->addSecond()]);
            }
            $subject['guest']->post('/auth/login/link/verify', ['token' => $token, 'secret' => $secret])->assertStatus(422)->assertJsonPath('error.message', 'Link inválido ou expirado. Solicite um novo link de acesso.');
        }
    }

    public function test_rejeita_dados_malformados_e_requisicoes_sem_csrf(): void
    {
        $guest = AcessoAgent::guest($this);
        $guest->post('/auth/login/code', ['email' => 'invalid'])->assertStatus(422);
        $this->verificar($guest, str_repeat('x', 43), '123')->assertStatus(422);
        $guest->post('/auth/login/code', ['email' => 'pessoa@teste.local'], [], false)->assertStatus(403);
    }

    public function test_apenas_uma_confirmacao_cria_sessao(): void
    {
        $c = $this->desafio();
        $before = Session::admin()->where('userId', $c['user']->id)->count();
        $this->verificar($c['guest'], $c['token'], $c['code'])->assertOk();
        $this->verificar(AcessoAgent::guest($this), $c['token'], $c['code'])->assertStatus(422);
        $this->assertSame($before + 1, Session::admin()->where('userId', $c['user']->id)->count());
    }
}
