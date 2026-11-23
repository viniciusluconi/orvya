<?php

namespace Tests\Feature;

use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\OutboundMessage;
use App\Models\PasswordResetToken;
use App\Models\User;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Acesso depois da remoção do SMS (11/2026): sem código de acesso, sem confirmação do celular e sem SMS+; a recuperação
 * de senha pela tela usa só o código do e-mail e o celular de Meu perfil é salvo sem código.
 */
class AcessoSemSmsTest extends TestCase
{
    use AcessoFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        foreach (['forgot:', 'reset-code:'] as $prefix) {
            app(RateLimitService::class)->resetPrefix($prefix);
        }
    }

    public function test_rotas_do_sms_foram_removidas(): void
    {
        ['agent' => $agent, 'email' => $email] = $this->escritorio();
        $guest = AcessoAgent::guest($this);
        $guest->post('/auth/login/code', ['email' => $email])->assertStatus(404);
        $guest->post('/auth/login/code/verify', ['token' => str_repeat('x', 43), 'code' => '123456'])->assertStatus(404);
        $guest->post('/auth/login/link/verify', ['token' => str_repeat('x', 43), 'secret' => str_repeat('s', 43)])->assertStatus(404);
        $guest->post('/webhooks/smsmais', [], ['Authorization' => 'Bearer x'], false)->assertStatus(404);
        $agent->post('/auth/phone/code', ['phone' => '45999991234'])->assertStatus(404);
        $agent->post('/auth/phone/verify', ['code' => '123456'])->assertStatus(404);
        $platform = $this->superAdmin('SUPER_ADMIN', ['PLATFORM']);
        $platform['agent']->put('/superadmin/integrations/sms', ['enabled' => true])->assertStatus(404);
        $this->assertArrayNotHasKey('phoneVerificationRequired', $agent->get('/auth/me')->assertOk()->json());
    }

    public function test_conta_sem_celular_confirmado_usa_o_app_normalmente(): void
    {
        ['agent' => $agent, 'user' => $user] = $this->escritorio();
        User::admin()->where('id', $user->id)->update(['phone' => '45999991234', 'phoneVerifiedAt' => null]);
        $agent->get('/auth/me')->assertOk()->assertJsonPath('user.phone', '45999991234');
        $agent->get('/auth/sessions')->assertOk();
    }

    public function test_recuperacao_pelo_codigo_do_email_ignora_o_canal_sms(): void
    {
        ['agent' => $agent, 'user' => $user, 'email' => $email] = $this->escritorio();
        User::admin()->where('id', $user->id)->update(['phone' => '45999991234', 'phoneVerifiedAt' => Carbon::now()]);
        $guest = AcessoAgent::guest($this);
        // Uma tela antiga que ainda peça SMS recebe o código no e-mail: a chave desconhecida é descartada.
        $r = $guest->post('/auth/forgot-password', ['email' => $email, 'channel' => 'SMS'])->assertOk();
        $this->assertEqualsCanonicalizing(['expiresAt', 'resendAt', 'token'], array_keys($r->json()));
        $mail = $this->ultimoEmail($email, 'password.reset');
        $this->assertStringContainsString('/reset-password/', (string) $mail->payload['html']);
        $this->assertSame('EMAIL', PasswordResetToken::admin()->where('requestTokenHash', Crypto::sha256($r->json('token')))->value('channel'));
        $code = $this->codigoEnviado($email, 'password.reset');
        $nova = 'Senha-Recuperada-Por-Email-2026!';
        $guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => $code === '000000' ? '111111' : '000000', 'password' => $nova])->assertStatus(422)->assertJsonPath('error.code', 'RESET_CODE_INVALID');
        $guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => $code, 'password' => $nova])->assertStatus(204);
        $agent->get('/auth/me')->assertStatus(401);
        AcessoAgent::guest($this)->login($email, $nova)->assertOk();
        // Código de uso único: o pedido já usado recusa até o código certo.
        $guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => $code, 'password' => 'Outra-Senha-2026!'])->assertStatus(422)->assertJsonPath('error.code', 'RESET_CODE_INVALID');
        $this->assertSame('EMAIL', AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.password.reset')->firstOrFail()->after['channel']);
        $this->assertNotNull(User::admin()->find($user->id)->emailVerifiedAt);
    }

    public function test_recuperacao_nao_revela_a_conta_e_bloqueia_apos_cinco_erros(): void
    {
        ['email' => $email] = $this->escritorio();
        $guest = AcessoAgent::guest($this);
        $semConta = $guest->post('/auth/forgot-password', ['email' => 'ninguem-'.self::uid().'@teste.local'])->assertOk();
        $this->assertEqualsCanonicalizing(['expiresAt', 'resendAt', 'token'], array_keys($semConta->json()));
        $recusa = static fn ($response) => [$response->status(), $response->json('error.code'), $response->json('error.message')];
        $esperada = [422, 'RESET_CODE_INVALID', 'Código inválido ou expirado. Confira os seis dígitos ou solicite um novo código.'];
        $this->assertSame($esperada, $recusa($guest->post('/auth/reset-password/code', ['token' => $semConta->json('token'), 'code' => '123456', 'password' => 'Senha-2026!'])));

        $r = $guest->post('/auth/forgot-password', ['email' => $email])->assertOk();
        $guest->post('/auth/forgot-password', ['email' => $email])->assertStatus(429)->assertJsonPath('error.code', 'RESET_RESEND_WAIT');
        $code = $this->codigoEnviado($email, 'password.reset');
        $wrong = $code === '000000' ? '111111' : '000000';
        for ($i = 0; $i < 5; $i++) {
            $this->assertSame($esperada, $recusa($guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => $wrong, 'password' => 'Senha-Nova-2026!'])));
        }
        // Depois de cinco erros, nem o código certo troca a senha, e a recusa continua a mesma.
        $this->assertSame($esperada, $recusa($guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => $code, 'password' => 'Senha-Nova-2026!'])));
        $this->assertSame(5, PasswordResetToken::admin()->where('requestTokenHash', Crypto::sha256($r->json('token')))->value('attempts'));
        AcessoAgent::guest($this)->login($email)->assertOk();
        AcessoAgent::guest($this)->login($email, 'Senha-Nova-2026!')->assertStatus(401);
    }

    public function test_celular_do_perfil_salva_sem_codigo_e_apaga_a_confirmacao_antiga(): void
    {
        ['agent' => $agent, 'user' => $user] = $this->escritorio();
        User::admin()->where('id', $user->id)->update(['phone' => '45999991234', 'phoneVerifiedAt' => Carbon::now()]);
        $agent->put('/auth/phone', ['phone' => '459'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'phone');
        // O mesmo número mantém a confirmação feita antes da remoção do SMS.
        $agent->put('/auth/phone', ['phone' => '(45) 99999-1234'])->assertOk()->assertJsonPath('phone', '45999991234');
        $this->assertNotNull(User::admin()->find($user->id)->phoneVerifiedAt);
        $this->assertSame(0, AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.phone.changed')->count());
        $agent->put('/auth/phone', ['phone' => '+55 45 98888-7777'])->assertOk()->assertJsonPath('phone', '45988887777');
        $fresh = User::admin()->find($user->id);
        $this->assertSame(['45988887777', null], [$fresh->phone, $fresh->phoneVerifiedAt]);
        $audit = AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.phone.changed')->firstOrFail();
        $this->assertSame([['phoneLast4' => '1234'], ['phoneLast4' => '7777']], [$audit->before, $audit->after]);
        $this->assertSame(0, OutboundMessage::admin()->where('to', $fresh->email)->where('template', 'phone.changed')->count());
        $agent->get('/auth/me')->assertOk()->assertJsonPath('user.phone', '45988887777')->assertJsonPath('user.phoneVerifiedAt', null);
    }
}
