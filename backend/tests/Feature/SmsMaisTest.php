<?php

namespace Tests\Feature;

use App\Core\Services\RateLimitService;
use App\Core\Services\SmsMaisService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\GlobalSetting;
use App\Models\OutboundMessage;
use App\Models\PasswordResetToken;
use App\Models\PendingSignup;
use App\Models\PhoneVerification;
use App\Models\SmsMessage;
use App\Models\User;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** SMS+ (smsmais.com): integração no painel, webhook, celular obrigatório, cadastro e recuperação de senha por SMS. */
class SmsMaisTest extends TestCase
{
    use AcessoFixtures;
    use SmsMaisFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        foreach (['signup:resend:', 'signup:verify:', 'phone:', 'forgot:', 'reset-code:'] as $prefix) {
            app(RateLimitService::class)->resetPrefix($prefix);
        }
        $this->isolarSms();
    }

    protected function tearDown(): void
    {
        $this->encerrarSms();
        parent::tearDown();
    }

    public function test_painel_configura_testa_e_liga_o_sms_mais_sem_expor_os_tokens(): void
    {
        $sa = $this->superAdmin();
        $sa['agent']->put('/superadmin/integrations/sms', ['enabled' => true, 'apiToken' => self::SMS_API_TOKEN, 'webhookToken' => 'curto'])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'webhookToken');
        $sa['agent']->put('/superadmin/integrations/sms', ['enabled' => false, 'apiToken' => self::SMS_API_TOKEN, 'webhookToken' => self::SMS_WEBHOOK_TOKEN])->assertOk();
        $view = $sa['agent']->get('/superadmin/integrations')->assertOk();
        $this->assertSame([true, false, false, 'SANDBOX'], [$view->json('sms.configured'), $view->json('sms.enabled'), $view->json('sms.active'), $view->json('sms.environment')]);
        $this->assertSame('••••'.substr(self::SMS_API_TOKEN, -4), $view->json('sms.tokenMasked'));
        $this->assertStringEndsWith('/api/v1/webhooks/smsmais', (string) $view->json('sms.webhookUrl'));
        $this->assertStringNotContainsString(self::SMS_API_TOKEN, $view->getContent());
        $this->assertStringNotContainsString(self::SMS_WEBHOOK_TOKEN, $view->getContent());
        $this->assertFalse(AcessoAgent::guest($this)->get('/public/settings')->json('smsVerificationEnabled'));

        $test = $sa['agent']->post('/superadmin/integrations/sms/test', [])->assertOk();
        $this->assertSame([true, 12.5, 125], [$test->json('ok'), $test->json('balance'), $test->json('smsAvailable')]);
        $this->assertSame([], $this->smsEnviados());
        $sa['agent']->post('/superadmin/integrations/sms/test', ['phone' => '(45) 99999-1234'])->assertOk()->assertJsonPath('ok', true);
        $sms = $this->ultimoSms();
        $this->assertSame(['5545999991234', 'Bearer '.self::SMS_API_TOKEN], [$sms['to'], $sms['authorization']]);
        $this->assertSame($sms['id'], $sms['idempotency']);

        $sa['agent']->put('/superadmin/integrations/sms/enabled', ['enabled' => true])->assertOk()->assertJsonPath('active', true);
        $this->assertTrue(AcessoAgent::guest($this)->get('/public/settings')->json('smsVerificationEnabled'));
        $this->assertSame('sms', collect($sa['agent']->get('/superadmin/integrations/overview')->json('items'))->firstWhere('key', 'sms')['key']);
        // O superadministrador não precisa confirmar celular para usar o painel.
        $sa['agent']->get('/auth/me')->assertOk()->assertJsonPath('phoneVerificationRequired', false);
        $sa['agent']->get('/superadmin/integrations')->assertOk();
    }

    public function test_webhook_exige_o_token_e_atualiza_o_status_sem_guardar_o_texto(): void
    {
        $this->ligarSms();
        $message = SmsMessage::admin()->create(['purpose' => 'SIGNUP', 'phoneLast4' => '1234', 'status' => 'queued']);
        $body = [['externalid' => $message->id, 'to' => '5545999991234', 'delivery' => 'DELIVERED', 'msg' => 'Orvya: seu codigo de cadastro e 123456.', 'data_entrega' => '2026-11-11 10:00:00']];
        $guest = AcessoAgent::guest($this);
        $guest->post('/webhooks/smsmais', $body, [], false)->assertStatus(401)->assertJsonPath('error.code', 'WEBHOOK_UNAUTHORIZED');
        $guest->post('/webhooks/smsmais', $body, ['Authorization' => 'Bearer outro-token-qualquer-1234'], false)->assertStatus(401);
        $guest->post('/webhooks/smsmais', $body, ['Authorization' => 'Bearer '.self::SMS_WEBHOOK_TOKEN], false)->assertOk()->assertJson(['received' => 1, 'updated' => 1]);
        $this->assertSame('delivered', SmsMessage::admin()->find($message->id)->status);
        $this->assertNotNull(GlobalSetting::admin()->find(SmsMaisService::SETTING_KEY.'.lastWebhook'));
        $this->assertStringNotContainsString('123456', json_encode(SmsMessage::admin()->find($message->id)->getAttributes()));
    }

    public function test_com_sms_ligado_o_aplicativo_so_abre_depois_de_confirmar_o_celular(): void
    {
        ['agent' => $agent, 'user' => $user] = $this->escritorio();
        $agent->get('/auth/sessions')->assertOk();
        $this->ligarSms();
        $agent->get('/auth/sessions')->assertStatus(403)->assertJsonPath('error.code', 'PHONE_VERIFICATION_REQUIRED');
        $pending = $agent->get('/auth/me')->assertOk()->assertJsonPath('phoneVerificationRequired', true);
        $this->assertArrayNotHasKey('icalToken', $pending->json('preferences'));

        $phone = self::celular();
        $sent = $agent->post('/auth/phone/code', ['phone' => '+55 '.substr($phone, 0, 2).' '.substr($phone, 2)])->assertOk();
        $this->assertSame($phone, $sent->json('phone'));
        $sms = $this->ultimoSms();
        $this->assertSame('55'.$phone, $sms['to']);
        $this->assertLessThanOrEqual(SmsMaisService::MAX_LENGTH, mb_strlen($sms['msg']));
        $this->assertSame(1, preg_match('/^[\x20-\x7E]+$/', $sms['msg']), 'SMS com caracteres fora do alfabeto GSM básico');
        $log = SmsMessage::admin()->find($sms['id']);
        $this->assertSame(['PHONE_VERIFICATION', $user->id, substr($phone, -4), 'queued', 'smsmais-1'], [$log->purpose, $log->userId, $log->phoneLast4, $log->status, $log->providerId]);
        $agent->post('/auth/phone/code', ['phone' => $phone])->assertStatus(429)->assertJsonPath('error.code', 'PHONE_RESEND_WAIT');

        $code = $this->codigoSms();
        $agent->post('/auth/phone/verify', ['code' => self::outroCodigo($code)])->assertStatus(422)->assertJsonPath('error.code', 'PHONE_CODE_INVALID');
        $agent->get('/auth/sessions')->assertStatus(403);
        $agent->post('/auth/phone/verify', ['code' => $code])->assertOk()->assertJsonPath('phone', $phone);
        $fresh = User::admin()->find($user->id);
        $this->assertSame($phone, $fresh->phone);
        $this->assertNotNull($fresh->phoneVerifiedAt);
        $this->assertSame(1, AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.phone.verified')->count());
        $agent->get('/auth/sessions')->assertOk();
        $me = $agent->get('/auth/me')->assertOk();
        $this->assertSame([false, $phone], [$me->json('phoneVerificationRequired'), $me->json('user.phone')]);
        // Código de uso único.
        $agent->post('/auth/phone/verify', ['code' => $code])->assertStatus(422)->assertJsonPath('error.code', 'PHONE_CODE_EXPIRED');
    }

    public function test_codigo_do_celular_bloqueia_depois_de_cinco_erros_e_expira(): void
    {
        ['agent' => $agent, 'user' => $user] = $this->escritorio();
        $this->ligarSms();
        $agent->post('/auth/phone/code', ['phone' => self::celular()])->assertOk();
        $code = $this->codigoSms();
        for ($i = 0; $i < 5; $i++) {
            $agent->post('/auth/phone/verify', ['code' => self::outroCodigo($code)])->assertStatus(422)->assertJsonPath('error.code', 'PHONE_CODE_INVALID');
        }
        $agent->post('/auth/phone/verify', ['code' => $code])->assertStatus(422)->assertJsonPath('error.code', 'PHONE_CODE_LOCKED');
        // Novo código depois do intervalo; vencido, não confirma.
        PhoneVerification::admin()->where('userId', $user->id)->update(['sentAt' => Carbon::now()->subMinutes(2)]);
        $agent->post('/auth/phone/code', ['phone' => self::celular()])->assertOk();
        PhoneVerification::admin()->where('userId', $user->id)->update(['expiresAt' => Carbon::now()->subSecond()]);
        $agent->post('/auth/phone/verify', ['code' => $this->codigoSms()])->assertStatus(422)->assertJsonPath('error.code', 'PHONE_CODE_EXPIRED');
        $this->assertNull(User::admin()->find($user->id)->phoneVerifiedAt);
    }

    public function test_sms_recusado_pelo_sms_mais_aparece_no_campo_e_nao_conta_o_intervalo(): void
    {
        ['agent' => $agent, 'user' => $user] = $this->escritorio();
        $this->ligarSms();
        $this->simularSmsMais(200, [['id' => null, 'status' => 'invalid_number']]);
        $agent->post('/auth/phone/code', ['phone' => self::celular()])->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0.path', 'phone')
            ->assertJsonPath('error.details.fieldErrors.0.message', 'Não foi possível enviar SMS para este celular. Confira o número.');
        $this->assertSame(0, PhoneVerification::admin()->where('userId', $user->id)->count());
        $this->assertSame('failed', SmsMessage::admin()->where('userId', $user->id)->value('status'));
        $this->simularSmsMais(402, ['error' => 'insufficient_balance']);
        $agent->post('/auth/phone/code', ['phone' => self::celular()])->assertStatus(502)->assertJsonPath('error.code', 'SMS_UNAVAILABLE');
    }

    public function test_trocar_celular_confirmado_pede_a_senha_e_avisa_por_email(): void
    {
        ['agent' => $agent, 'user' => $user, 'email' => $email] = $this->escritorio();
        $old = self::celular();
        User::admin()->where('id', $user->id)->update(['phone' => $old, 'phoneVerifiedAt' => Carbon::now(), 'passwordChangedAt' => null]);
        $this->ligarSms();
        $agent->get('/auth/sessions')->assertOk();
        $new = self::celular();
        $agent->post('/auth/phone/code', ['phone' => $old])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Este celular já está confirmado na sua conta.');
        $agent->post('/auth/phone/code', ['phone' => $new])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'password');
        $agent->post('/auth/phone/code', ['phone' => $new, 'password' => 'senha-errada'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Senha incorreta.');
        $this->assertSame([], $this->smsEnviados());
        $guest = AcessoAgent::guest($this);
        $oldReset = $guest->post('/auth/forgot-password', ['email' => $email, 'channel' => 'SMS'])->assertOk()->json('token');
        $oldCode = $this->codigoSms();
        $agent->post('/auth/phone/code', ['phone' => $new, 'password' => self::PASSWORD])->assertOk();
        // Até confirmar o código, o celular anterior continua valendo.
        $this->assertSame($old, User::admin()->find($user->id)->phone);
        $agent->post('/auth/phone/verify', ['code' => $this->codigoSms()])->assertOk();
        $this->assertSame($new, User::admin()->find($user->id)->phone);
        $guest->post('/auth/reset-password/code', ['token' => $oldReset, 'code' => $oldCode, 'password' => 'Senha-Nova-2026!'])->assertStatus(422)->assertJsonPath('error.code', 'RESET_CODE_INVALID');
        $agent->get('/auth/sessions')->assertOk();
        $this->assertSame(1, AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.phone.changed')->count());
        $notice = $this->ultimoEmail($email, 'phone.changed');
        $this->assertStringContainsString(substr($new, -4), (string) $notice->payload['html']);
        $this->assertStringNotContainsString($new, (string) $notice->payload['html']);
    }

    public function test_cadastro_com_sms_ligado_confirma_so_pelo_codigo_do_sms(): void
    {
        $this->ligarSms();
        $email = 'sms-'.self::uid().'@teste.local';
        $phone = self::celular();
        $agent = AcessoAgent::guest($this);
        $r = $agent->post('/auth/signup', ['name' => 'Pessoa SMS', 'email' => $email, 'phone' => $phone, 'password' => 'Senha-Bem-Segura-2026!'])->assertStatus(201);
        $this->assertSame(['SMS', $phone, $email], [$r->json('channel'), $r->json('phone'), $r->json('email')]);
        $token = (string) $r->json('token');
        // Nenhum e-mail de confirmação: o código vai só por SMS.
        $this->assertSame(0, OutboundMessage::admin()->where('to', $email)->where('template', 'signup-verification')->count());
        $this->assertSame('55'.$phone, $this->ultimoSms()['to']);
        $this->assertSame('SIGNUP', SmsMessage::admin()->find($this->ultimoSms()['id'])->purpose);
        $first = $this->codigoSms();
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => self::outroCodigo($first)])->assertStatus(422)->assertJsonPath('error.code', 'SIGNUP_CODE_INVALID');

        // Corrige o celular: o novo código vai para o número novo e o anterior deixa de valer.
        $corrected = self::celular();
        PendingSignup::admin()->where('tokenHash', Crypto::sha256($token))->update(['sentAt' => Carbon::now()->subSeconds(61)]);
        $agent->post('/auth/signup/resend', ['token' => $token, 'phone' => $corrected])->assertOk()->assertJsonPath('phone', $corrected)->assertJsonPath('channel', 'SMS');
        $this->assertSame('55'.$corrected, $this->ultimoSms()['to']);
        $second = $this->codigoSms();
        if ($first !== $second) {
            $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $first])->assertStatus(422);
        }
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $second])->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $user = User::admin()->where('email', $email)->firstOrFail();
        $this->assertSame($corrected, $user->phone);
        $this->assertNotNull($user->phoneVerifiedAt);
        $this->assertNull($user->emailVerifiedAt);
        $agent->get('/auth/me')->assertOk()->assertJsonPath('phoneVerificationRequired', false);
        $agent->get('/auth/sessions')->assertOk();
        $audit = AuditLog::admin()->where('action', 'tenant.signup')->where('actorId', $user->id)->firstOrFail();
        $this->assertSame(['emailVerified' => false, 'phoneVerified' => true], $audit->after);
    }

    public function test_cadastro_por_sms_nao_assume_o_pre_registro_de_um_convite(): void
    {
        // O convite grava pela conexão do escritório, que não enxerga a transação isolada: escritório e convite antes dela.
        $this->encerrarSms();
        $office = $this->escritorio();
        $invited = 'pre-'.self::uid().'@teste.local';
        $office['agent']->post('/office/members', ['name' => 'Pré Registrado', 'email' => $invited, 'profile' => 'COLLABORATOR'])->assertStatus(201);
        $this->isolarSms();
        $this->ligarSms();
        AcessoAgent::guest($this)->post('/auth/signup', ['name' => 'Intruso', 'email' => $invited, 'phone' => self::celular(), 'password' => 'Senha-Bem-Segura-2026!'])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Este e-mail tem um convite pendente. Use o link do convite recebido por e-mail para criar seu acesso.');
        $this->assertSame([], $this->smsEnviados());
    }

    public function test_recuperacao_de_senha_por_sms_ou_pelo_codigo_do_email(): void
    {
        ['agent' => $agent, 'user' => $user, 'email' => $email] = $this->escritorio();
        $phone = self::celular();
        User::admin()->where('id', $user->id)->update(['phone' => $phone, 'phoneVerifiedAt' => Carbon::now()]);
        $this->ligarSms();
        $guest = AcessoAgent::guest($this);

        $r = $guest->post('/auth/forgot-password', ['email' => $email, 'channel' => 'SMS'])->assertOk()->assertJsonPath('channel', 'SMS');
        $sms = $this->ultimoSms();
        $this->assertSame('55'.$phone, $sms['to']);
        $this->assertSame('PASSWORD_RESET', SmsMessage::admin()->find($sms['id'])->purpose);
        $this->assertSame(0, OutboundMessage::admin()->where('to', $email)->where('template', 'password.reset')->count());
        $code = $this->codigoSms();
        $nova = 'Senha-Recuperada-Por-Sms-2026!';
        $guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => self::outroCodigo($code), 'password' => $nova])->assertStatus(422)->assertJsonPath('error.code', 'RESET_CODE_INVALID');
        $guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => $code, 'password' => $nova])->assertStatus(204);
        $agent->get('/auth/me')->assertStatus(401);
        AcessoAgent::guest($this)->login($email, $nova)->assertOk();
        // Código de uso único: o pedido já usado recusa até o código certo, sem trocar a senha de novo.
        $guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => $code, 'password' => 'Outra-Senha-2026!'])->assertStatus(422)->assertJsonPath('error.code', 'RESET_CODE_INVALID');
        AcessoAgent::guest($this)->login($email, $nova)->assertOk();
        $this->assertSame('SMS', AuditLog::admin()->where('entityId', $user->id)->where('action', 'auth.password.reset')->firstOrFail()->after['channel']);

        // Pelo e-mail, o mesmo pedido traz o código (e o link de sempre).
        $byMail = $guest->post('/auth/forgot-password', ['email' => $email, 'channel' => 'EMAIL'])->assertOk()->assertJsonPath('channel', 'EMAIL');
        $mail = $this->ultimoEmail($email, 'password.reset');
        $this->assertStringContainsString('/reset-password/', (string) $mail->payload['html']);
        $mailCode = $this->codigoEnviado($email, 'password.reset');
        $guest->post('/auth/reset-password/code', ['token' => $byMail->json('token'), 'code' => $mailCode, 'password' => 'Senha-Recuperada-Por-Email-2026!'])->assertStatus(204);
        $this->assertNotNull(User::admin()->find($user->id)->emailVerifiedAt);
        AcessoAgent::guest($this)->login($email, 'Senha-Recuperada-Por-Email-2026!')->assertOk();
    }

    public function test_recuperacao_por_sms_nao_revela_conta_nem_celular_e_bloqueia_apos_cinco_erros(): void
    {
        ['user' => $user, 'email' => $email] = $this->escritorio();
        $this->ligarSms();
        $guest = AcessoAgent::guest($this);
        // Sem celular confirmado ou sem conta: mesma resposta e nenhum SMS.
        $semCelular = $guest->post('/auth/forgot-password', ['email' => $email, 'channel' => 'SMS'])->assertOk();
        $semConta = $guest->post('/auth/forgot-password', ['email' => 'ninguem-'.self::uid().'@teste.local', 'channel' => 'SMS'])->assertOk();
        foreach ([$semCelular, $semConta] as $r) {
            $keys = array_keys($r->json());
            sort($keys);
            $this->assertSame(['channel', 'expiresAt', 'resendAt', 'token'], $keys);
        }
        $this->assertSame([], $this->smsEnviados());
        // A conferência do código também não revela a conta: sem pedido gravado, a recusa é a mesma do código errado.
        $recusa = static fn ($response) => [$response->status(), $response->json('error.code'), $response->json('error.message')];
        $esperada = [422, 'RESET_CODE_INVALID', 'Código inválido ou expirado. Confira os seis dígitos ou solicite um novo código.'];
        foreach ([$semConta, $semCelular] as $sem) {
            $this->assertSame($esperada, $recusa($guest->post('/auth/reset-password/code', ['token' => $sem->json('token'), 'code' => '123456', 'password' => 'Senha-2026!'])));
        }
        $this->assertSame($esperada, $recusa($guest->post('/auth/reset-password/code', ['token' => str_repeat('x', 43), 'code' => '123456', 'password' => 'Senha-2026!'])));

        User::admin()->where('id', $user->id)->update(['phone' => self::celular(), 'phoneVerifiedAt' => Carbon::now()]);
        $guest->post('/auth/forgot-password', ['email' => $email, 'channel' => 'SMS'])->assertStatus(429)->assertJsonPath('error.code', 'RESET_RESEND_WAIT');
        app(RateLimitService::class)->resetPrefix('forgot:cooldown:');
        $r = $guest->post('/auth/forgot-password', ['email' => $email, 'channel' => 'SMS'])->assertOk();
        $code = $this->codigoSms();
        for ($i = 0; $i < 5; $i++) {
            $this->assertSame($esperada, $recusa($guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => self::outroCodigo($code), 'password' => 'Senha-Nova-2026!'])));
        }
        // Depois de cinco erros, nem o código certo troca a senha, e a recusa continua a mesma.
        $this->assertSame($esperada, $recusa($guest->post('/auth/reset-password/code', ['token' => $r->json('token'), 'code' => $code, 'password' => 'Senha-Nova-2026!'])));
        $this->assertSame(5, PasswordResetToken::admin()->where('requestTokenHash', Crypto::sha256($r->json('token')))->value('attempts'));
        $this->assertNull(PasswordResetToken::admin()->where('requestTokenHash', Crypto::sha256($r->json('token')))->value('usedAt'));
        AcessoAgent::guest($this)->login($email)->assertOk();
        AcessoAgent::guest($this)->login($email, 'Senha-Nova-2026!')->assertStatus(401);
    }
}
