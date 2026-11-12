<?php

namespace Tests\Feature;

use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\LoginChallenge;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\Session;
use App\Models\SmsMessage;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Código de acesso por SMS (SMS+) para o celular confirmado; o link por e-mail deixou de ser enviado. */
class LoginCodeTest extends TestCase
{
    use AcessoFixtures;
    use SmsMaisFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        app(RateLimitService::class)->resetPrefix('login-code:');
        $this->isolarSms();
        $this->ligarSms();
    }

    protected function tearDown(): void
    {
        $this->encerrarSms();
        parent::tearDown();
    }

    /** Conta com celular confirmado: só ela recebe o código. */
    private function comCelular(string $userId): string
    {
        $phone = self::celular();
        User::admin()->where('id', $userId)->update(['phone' => $phone, 'phoneVerifiedAt' => Carbon::now()]);

        return $phone;
    }

    /** @return array<string, mixed> */
    private function desafio(): array
    {
        $subject = $this->escritorio();
        $phone = $this->comCelular($subject['user']->id);
        $guest = AcessoAgent::guest($this);
        $sent = $guest->post('/auth/login/code', ['email' => $subject['email']]);
        $sent->assertOk();

        return $subject + ['guest' => $guest, 'phone' => $phone, 'token' => (string) $sent->json('token'), 'code' => $this->codigoSms()];
    }

    private function verificar(AcessoAgent $g, string $token, string $code, bool $remember = false): TestResponse
    {
        return $g->post('/auth/login/code/verify', ['token' => $token, 'code' => $code, 'remember' => $remember]);
    }

    public function test_envia_codigo_por_sms_cria_cookie_persistente_registra_o_metodo_e_impede_reutilizacao(): void
    {
        $c = $this->desafio();
        $sms = $this->ultimoSms();
        $this->assertSame('55'.$c['phone'], $sms['to']);
        $this->assertSame(['LOGIN', $c['user']->id], [SmsMessage::admin()->find($sms['id'])->purpose, SmsMessage::admin()->find($sms['id'])->userId]);
        $stored = LoginChallenge::admin()->where('email', $c['email'])->firstOrFail();
        $this->assertNotSame($c['code'], $stored->codeHash);
        $this->assertNotSame($c['token'], $stored->tokenHash);
        $this->assertNull($stored->linkHash);
        $this->assertLessThanOrEqual(600000, $stored->expiresAt->getTimestampMs() - $stored->createdAt->getTimestampMs());
        $entered = $this->verificar($c['guest'], $c['token'], $c['code'], true);
        $entered->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $sid = array_values(array_filter($entered->headers->getCookies(), static fn ($x) => $x->getName() === 'orvya_sid'))[0];
        $this->assertTrue($sid->isHttpOnly());
        $this->assertGreaterThan(0, $sid->getMaxAge());
        $c['guest']->get('/auth/me')->assertJsonPath('user.id', $c['user']->id);
        $this->assertSame(['method' => 'SMS_CODE'], AuditLog::admin()->where('entityId', $c['user']->id)->where('action', 'auth.login')->orderByDesc('createdAt')->first()->after);
        $this->verificar($c['guest'], $c['token'], $c['code'])->assertStatus(422);
    }

    public function test_o_link_por_email_deixou_de_ser_enviado(): void
    {
        $c = $this->desafio();
        $this->assertSame(0, OutboundMessage::admin()->where('to', $c['email'])->where('template', 'login-code')->count());
        // Sem segredo de link no desafio: a rota antiga do link não abre sessão.
        $c['guest']->post('/auth/login/link/verify', ['token' => $c['token'], 'secret' => str_repeat('s', 43)])->assertStatus(422);
        $this->verificar($c['guest'], $c['token'], $c['code'])->assertOk();
    }

    public function test_conta_inexistente_desativada_ou_sem_celular_confirmado_recebe_o_mesmo_formato_e_nenhum_sms(): void
    {
        $inactive = $this->escritorio();
        $this->comCelular($inactive['user']->id);
        User::admin()->where('id', $inactive['user']->id)->update(['isActive' => false]);
        $unverified = $this->escritorio();
        User::admin()->where('id', $unverified['user']->id)->update(['phone' => self::celular(), 'phoneVerifiedAt' => null]);
        foreach (['missing-'.self::uid().'@teste.local', $inactive['email'], $unverified['email']] as $email) {
            $guest = AcessoAgent::guest($this);
            $sent = $guest->post('/auth/login/code', ['email' => $email]);
            $sent->assertOk();
            $keys = array_keys($sent->json());
            sort($keys);
            $this->assertSame(['channel', 'email', 'expiresAt', 'resendAt', 'token'], $keys);
            $this->assertSame('SMS', $sent->json('channel'));
            $this->assertNull(LoginChallenge::admin()->where('email', $email)->value('userId'));
            $this->verificar($guest, $sent->json('token'), '123456')->assertStatus(422);
            $guest->post('/auth/login/code', ['email' => $email])->assertStatus(429);
        }
        $this->assertSame([], $this->smsEnviados());
    }

    public function test_pre_registro_por_convite_nao_recebe_codigo(): void
    {
        $email = 'convite-'.self::uid().'@teste.local';
        User::admin()->create(['email' => $email, 'name' => 'Convidado', 'passwordHash' => '!invite:'.Crypto::token(24), 'phone' => self::celular(), 'phoneVerifiedAt' => Carbon::now()]);
        $guest = AcessoAgent::guest($this);
        $guest->post('/auth/login/code', ['email' => $email])->assertOk();
        $this->assertSame([], $this->smsEnviados());
        $this->assertNull(LoginChallenge::admin()->where('email', $email)->value('userId'));
    }

    public function test_sem_o_sms_mais_ligado_o_acesso_por_codigo_fica_indisponivel(): void
    {
        $this->encerrarSms();
        $subject = $this->escritorio();
        AcessoAgent::guest($this)->post('/auth/login/code', ['email' => $subject['email']])
            ->assertStatus(422)->assertJsonPath('error.code', 'LOGIN_CODE_UNAVAILABLE');
        $this->assertSame(0, LoginChallenge::admin()->where('email', $subject['email'])->count());
        $this->assertSame(0, OutboundMessage::admin()->where('to', $subject['email'])->where('template', 'login-code')->count());
    }

    public function test_cinco_erros_esgotam_o_codigo_inclusive_com_o_codigo_certo(): void
    {
        $c = $this->desafio();
        $wrong = self::outroCodigo($c['code']);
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
        $this->verificar($c['guest'], $resent->json('token'), $this->codigoSms())->assertOk();
    }

    public static function revalidacoes(): array
    {
        return [['password'], ['email'], ['phone'], ['disabled'], ['membership']];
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
        } elseif ($field === 'phone') {
            // O código foi para o número anterior: trocar o celular invalida o desafio.
            User::admin()->where('id', $c['user']->id)->update(['phone' => self::celular()]);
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
            $this->comCelular($subject['user']->id);
            $guest = AcessoAgent::guest($this);
            $sent = $guest->post('/auth/login/code', ['email' => $subject['email']]);
            $this->verificar($guest, $sent->json('token'), $this->codigoSms())->assertOk()->assertJsonPath('redirectTo', $target);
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
