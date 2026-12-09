<?php

namespace Tests\Feature;

use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\AuditLog;
use App\Models\GlobalSetting;
use App\Models\Membership;
use App\Models\PendingSignup;
use App\Models\Plan;
use App\Models\PlanPrice;
use App\Models\Session;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;
use App\Models\UserPreference;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Tests\TestCase;

class SignupTest extends TestCase
{
    use AcessoFixtures;

    /** Limpa os contadores por chave de cadastro: os testes criam vários cadastros no mesmo IP. */
    private function limparLimites(): void
    {
        foreach (['signup:ip:', 'signup:resend:', 'signup:verify:'] as $prefix) {
            app(RateLimitService::class)->resetPrefix($prefix);
        }
    }

    protected function setUp(): void
    {
        parent::setUp();
        $this->limparLimites();
    }

    /** @return array<string, mixed> */
    private function iniciar(array $extra = []): array
    {
        $input = $extra + ['name' => 'Pessoa Nova', 'officeName' => 'Novo escritório '.self::uid(), 'email' => 'verificacao-'.self::uid().'@teste.local', 'phone' => '(45) 99999-1234', 'password' => 'Senha-Bem-Segura-2026!', 'attribution' => ['sources' => ['INSTAGRAM', 'REFERRAL', 'OTHER'], 'other' => 'Podcast jurídico']];
        $agent = AcessoAgent::guest($this);
        $response = $agent->post('/auth/signup', $input);
        $response->assertStatus(201);

        return ['agent' => $agent, 'input' => $input, 'token' => (string) $response->json('token'), 'response' => $response];
    }

    public function test_exige_confirmacao_antes_de_criar_conta_e_escritorio(): void
    {
        ['agent' => $agent, 'input' => $input, 'token' => $token, 'response' => $response] = $this->iniciar();
        $keys = array_keys($response->json());
        sort($keys);
        $this->assertSame(['email', 'expiresAt', 'phone', 'resendAt', 'token'], $keys);
        // O código vai só por e-mail; o celular é opcional e, quando informado, não é confirmado.
        $this->assertSame('45999991234', $response->json('phone'));
        $this->assertSame('EMAIL', PendingSignup::admin()->where('tokenHash', Crypto::sha256($token))->value('channel'));
        $agent->get('/auth/me')->assertStatus(401);
        $this->assertNull(User::admin()->where('email', $input['email'])->first());
        $this->assertNull(Tenant::admin()->where('name', $input['officeName'])->first());
        $code = $this->codigoEnviado($input['email'], 'signup-verification');
        $invalid = $code === '000000' ? '111111' : '000000';
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $invalid])->assertStatus(422)->assertJsonPath('error.code', 'SIGNUP_CODE_INVALID');
        $agent->get('/auth/me')->assertStatus(401);
        $result = $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $code]);
        $result->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $this->assertArrayNotHasKey('conversions', $result->json());
        $me = $agent->get('/auth/me')->assertOk()->json();
        $this->assertSame([$input['email'], true], [$me['user']['email'], $me['user']['welcomeOabPending']]);
        $this->assertSame('COORDINATOR', $me['membership']['profile']);
        $this->assertSame('TRIAL', $me['tenant']['status']);
        $user = User::admin()->where('email', $input['email'])->firstOrFail();
        $this->assertNotNull($user->emailVerifiedAt);
        $this->assertSame('45999991234', $user->phone);
        $this->assertNull($user->phoneVerifiedAt);
        $this->assertArrayNotHasKey('phoneVerificationRequired', $me);
        $this->assertSame($input['attribution']['sources'], $user->signupSources);
        $this->assertSame('Podcast jurídico', $user->signupSourceOther);
        $this->assertStringStartsWith('$argon2id$', $user->passwordHash);
        $this->assertNotNull($user->passwordChangedAt);
        $this->assertSame($me['tenant']['id'], $user->lastTenantId);
        $this->assertNotNull(UserPreference::admin()->find($user->id));
        // Reconfirmação com o mesmo código é idempotente e não cria outro escritório.
        $replay = AcessoAgent::guest($this)->post('/auth/signup/verify', ['token' => $token, 'code' => $code]);
        $replay->assertOk()->assertJsonPath('redirectTo', '/login?signup=confirmed');
        $this->assertSame(1, Tenant::admin()->where('name', $input['officeName'])->count());
    }

    public function test_app_do_iphone_pede_a_sessao_longa_ao_confirmar_o_cadastro(): void
    {
        ['agent' => $agent, 'input' => $input, 'token' => $token] = $this->iniciar(['origin' => ['utm_source' => 'ios-app']]);
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $this->codigoEnviado($input['email'], 'signup-verification'), 'remember' => true])
            ->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $user = User::admin()->where('email', $input['email'])->firstOrFail();
        $this->assertSame([true], Session::admin()->where('userId', $user->id)->pluck('remember')->map(fn ($v) => (bool) $v)->all());
        $this->assertSame('ios-app', TenantAttribution::admin()->where('tenantId', $user->lastTenantId)->value('utmSource'));

        // O web não envia: a sessão do cadastro continua a curta.
        ['agent' => $web, 'input' => $other, 'token' => $webToken] = $this->iniciar();
        $web->post('/auth/signup/verify', ['token' => $webToken, 'code' => $this->codigoEnviado($other['email'], 'signup-verification')])->assertOk();
        $otherId = User::admin()->where('email', $other['email'])->value('id');
        $this->assertSame([false], Session::admin()->where('userId', $otherId)->pluck('remember')->map(fn ($v) => (bool) $v)->all());
    }

    public function test_cadastro_grava_a_carteira_de_processos_e_o_objetivo_da_configuracao_inicial(): void
    {
        ['agent' => $agent, 'input' => $input, 'token' => $token] = $this->iniciar(['processVolume' => 'FROM_51_TO_150']);
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $this->codigoEnviado($input['email'], 'signup-verification')])->assertOk();
        $user = User::admin()->where('email', $input['email'])->firstOrFail();
        $this->assertSame(['FROM_51_TO_150', null], [$user->signupProcessVolume, $user->signupGoal]);
        // Objetivo escolhido em /boas-vindas: escolher de novo troca o anterior; fora da lista, recusado.
        $agent->put('/me/signup-goal', ['goal' => 'PUBLICATIONS'])->assertNoContent();
        $agent->put('/me/signup-goal', ['goal' => 'TASKS'])->assertNoContent();
        $this->assertSame('TASKS', User::admin()->where('id', $user->id)->value('signupGoal'));
        $agent->put('/me/signup-goal', ['goal' => 'OUTRO'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'goal');
        $this->assertSame(2, AuditLog::admin()->where('action', 'user.signupGoal.update')->where('entityId', $user->id)->count());
        AcessoAgent::guest($this)->put('/me/signup-goal', ['goal' => 'TASKS'])->assertStatus(401);

        // Sem a pergunta (tela antiga), o cadastro segue aceito; uma faixa fora da lista é recusada.
        ['agent' => $old, 'input' => $plain, 'token' => $plainToken] = $this->iniciar();
        $old->post('/auth/signup/verify', ['token' => $plainToken, 'code' => $this->codigoEnviado($plain['email'], 'signup-verification')])->assertOk();
        $this->assertNull(User::admin()->where('email', $plain['email'])->value('signupProcessVolume'));
        AcessoAgent::guest($this)->post('/auth/signup', ['name' => 'Pessoa', 'email' => 'faixa-'.self::uid().'@teste.local', 'phone' => '(45) 99999-1234', 'password' => 'Senha-2026!', 'processVolume' => 'MUITOS'])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'processVolume');
    }

    public function test_cadastro_grava_no_escritorio_a_origem_que_chegou_pela_url(): void
    {
        $origin = ['gclid' => 'TESTE', 'utm_source' => 'Google', 'utm_campaign' => 'Software Jurídico', 'lp' => '/recursos/publicacoes', 'src' => 'www.google.com', 'ts' => '2026-11-18T14:03:00Z', 'fbclid' => 'inválido com espaço', 'outro' => 'ignorado'];
        ['agent' => $agent, 'input' => $input, 'token' => $token] = $this->iniciar(['origin' => $origin]);
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $this->codigoEnviado($input['email'], 'signup-verification')])->assertOk();
        $tenantId = User::admin()->where('email', $input['email'])->value('lastTenantId');
        $a = TenantAttribution::admin()->where('tenantId', $tenantId)->firstOrFail();
        $this->assertSame(['TESTE', 'google', 'software-juridico', '/recursos/publicacoes', 'google.com', 'EMAIL', null], [$a->gclid, $a->utmSource, $a->utmCampaign, $a->landingPage, $a->referrerDomain, $a->channel, $a->fbclid]);
        $this->assertSame('2026-11-18T14:03:00', $a->arrivedAt->utc()->format('Y-m-d\TH:i:s'));
        $this->assertNotNull($a->trialStartedAt, 'com a avaliação ligada, o teste começa no cadastro');
        // O "Como conheceu" segue na pessoa.
        $this->assertSame(['INSTAGRAM', 'REFERRAL', 'OTHER'], User::admin()->where('email', $input['email'])->value('signupSources'));

        // Sem origem na URL, o escritório ganha o registro sem campos de origem.
        ['agent' => $direct, 'input' => $plain, 'token' => $plainToken] = $this->iniciar();
        $direct->post('/auth/signup/verify', ['token' => $plainToken, 'code' => $this->codigoEnviado($plain['email'], 'signup-verification')])->assertOk();
        $b = TenantAttribution::admin()->where('tenantId', User::admin()->where('email', $plain['email'])->value('lastTenantId'))->firstOrFail();
        $this->assertSame([null, null, null], [$b->gclid, $b->utmSource, $b->landingPage]);
    }

    public function test_reenvio_respeita_intervalo_corrige_email_e_invalida_codigo_anterior(): void
    {
        ['agent' => $agent, 'input' => $input, 'token' => $token] = $this->iniciar();
        $old = $this->codigoEnviado($input['email'], 'signup-verification');
        $tokenHash = Crypto::sha256($token);
        $agent->post('/auth/signup/resend', ['token' => $token])->assertStatus(429)->assertJsonPath('error.code', 'SIGNUP_RESEND_WAIT');
        PendingSignup::admin()->where('tokenHash', $tokenHash)->update(['sentAt' => Carbon::now()->subSeconds(61)]);
        $corrected = 'correto-'.self::uid().'@teste.local';
        $resent = $agent->post('/auth/signup/resend', ['token' => $token, 'email' => $corrected]);
        $resent->assertOk()->assertJsonPath('email', $corrected);
        $new = $this->codigoEnviado($corrected, 'signup-verification');
        if ($old !== $new) {
            $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $old])->assertStatus(422);
        }
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $new])->assertOk();
        $agent->get('/auth/me')->assertJsonPath('user.email', $corrected);
        $this->assertNull(User::admin()->where('email', $input['email'])->first());
    }

    public function test_expira_e_bloqueia_depois_de_cinco_erros(): void
    {
        ['agent' => $agent, 'input' => $input, 'token' => $token] = $this->iniciar();
        $tokenHash = Crypto::sha256($token);
        $code = $this->codigoEnviado($input['email'], 'signup-verification');
        PendingSignup::admin()->where('tokenHash', $tokenHash)->update(['expiresAt' => Carbon::now()->subMillisecond()]);
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $code])->assertStatus(422)->assertJsonPath('error.code', 'SIGNUP_CODE_EXPIRED');
        PendingSignup::admin()->where('tokenHash', $tokenHash)->update(['expiresAt' => Carbon::now()->addMinutes(15)]);
        $wrong = $code === '000000' ? '111111' : '000000';
        for ($i = 0; $i < 6; $i++) {
            $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $wrong])->assertStatus(422);
        }
        $this->assertSame(5, PendingSignup::admin()->where('tokenHash', $tokenHash)->value('attempts'));
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $code])->assertStatus(422)->assertJsonPath('error.code', 'SIGNUP_CODE_LOCKED');
        $agent->get('/auth/me')->assertStatus(401);
    }

    /** Pré-cadastro gravado antes da remoção do SMS: o código do SMS não vale mais e o reenvio passa a ir por e-mail. */
    public function test_pre_cadastro_antigo_por_sms_recebe_o_novo_codigo_por_email(): void
    {
        ['agent' => $agent, 'input' => $input, 'token' => $token] = $this->iniciar();
        $tokenHash = Crypto::sha256($token);
        $code = $this->codigoEnviado($input['email'], 'signup-verification');
        PendingSignup::admin()->where('tokenHash', $tokenHash)->update(['channel' => 'SMS']);
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $code])->assertStatus(422)->assertJsonPath('error.code', 'SIGNUP_CODE_EXPIRED');
        $this->assertNull(User::admin()->where('email', $input['email'])->first());
        PendingSignup::admin()->where('tokenHash', $tokenHash)->update(['sentAt' => Carbon::now()->subSeconds(61)]);
        $agent->post('/auth/signup/resend', ['token' => $token])->assertOk();
        $this->assertSame('EMAIL', PendingSignup::admin()->where('tokenHash', $tokenHash)->value('channel'));
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $this->codigoEnviado($input['email'], 'signup-verification')])->assertOk();
        $this->assertNotNull(User::admin()->where('email', $input['email'])->value('emailVerifiedAt'));
    }

    /** O gênero do usuário foi removido; a tela antiga ainda o envia durante a troca de versão. */
    public function test_cadastro_descarta_o_genero_enviado_pela_tela_antiga(): void
    {
        foreach (['MALE', 'FEMALE', 'OUTRO', null] as $gender) {
            $this->limparLimites();
            $input = ['officeName' => 'Escritório '.self::uid(), 'name' => 'Pessoa', 'email' => 'cadastro-'.self::uid().'@teste.local', 'phone' => '45999991234', 'password' => 'Senha-Cadastro-Segura-2026!'];
            $agent = AcessoAgent::guest($this);
            $agent->post('/auth/signup', $input)->assertStatus(201);
            $agent->get('/auth/me')->assertStatus(401);
            $created = $agent->post('/auth/signup', $input + ['gender' => $gender, 'attribution' => ['sources' => ['GOOGLE'], 'other' => '']]);
            $created->assertStatus(201);
            $agent->post('/auth/signup/verify', ['token' => $created->json('token'), 'code' => $this->codigoEnviado($input['email'], 'signup-verification')])->assertOk();
            $me = $agent->get('/auth/me')->assertOk();
            $this->assertArrayNotHasKey('gender', $me->json('user'));
            $this->assertSame('COORDINATOR', $me->json('membership.profile'));
        }
        // Pré-cadastro gravado antes da troca, com o gênero no pacote cifrado: a confirmação cria a conta sem ele.
        $this->limparLimites();
        ['agent' => $agent, 'input' => $input, 'token' => $token] = $this->iniciar();
        $tokenHash = Crypto::sha256($token);
        $payload = json_decode(Crypto::decrypt(PendingSignup::admin()->where('tokenHash', $tokenHash)->value('payloadEnc')), true);
        $payload['user']['gender'] = 'FEMALE';
        PendingSignup::admin()->where('tokenHash', $tokenHash)->update(['payloadEnc' => Crypto::encrypt(json_encode($payload))]);
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $this->codigoEnviado($input['email'], 'signup-verification')])->assertOk();
        $this->assertArrayNotHasKey('gender', $agent->get('/auth/me')->assertOk()->json('user'));
        $this->assertArrayNotHasKey('gender', User::admin()->where('email', $input['email'])->firstOrFail()->getAttributes());
    }

    public function test_validacoes_de_cadastro(): void
    {
        $guest = AcessoAgent::guest($this);
        $r = $guest->post('/auth/signup', ['name' => 'P', 'email' => 'x', 'password' => '123']);
        $r->assertStatus(422);
        $fields = array_column($r->json('error.details.fieldErrors'), 'message', 'path');
        $this->assertSame('Informe seu nome.', $fields['name']);
        $this->assertSame('E-mail inválido.', $fields['email']);
        $this->assertSame('A senha deve ter pelo menos 6 caracteres.', $fields['password']);
        $o = $guest->post('/auth/signup', ['name' => 'Pessoa', 'email' => 'a'.self::uid().'@teste.local', 'password' => 'Senha-2026!', 'attribution' => ['sources' => ['OTHER'], 'other' => 'x']]);
        $o->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'attribution.other');
        // Celular opcional (12/2026); quem envia continua tendo o formato validado, com DDD e nono dígito.
        foreach (['4533334444', '(10) 99999-1234', '459999912345'] as $phone) {
            $guest->post('/auth/signup', ['name' => 'Pessoa', 'email' => 'a'.self::uid().'@teste.local', 'phone' => $phone, 'password' => 'Senha-2026!'])
                ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Informe um celular válido com DDD, como (45) 99999-9999.');
        }
    }

    /**
     * Celular opcional (12/2026): a etapa própria saiu do cadastro web e o escritório nasce sem o número, que a pessoa
     * informa depois em Meu perfil. A chave ausente não é o mesmo que vazia: quem envia o campo segue validado.
     */
    public function test_cadastro_sem_celular_cria_a_conta_com_o_numero_nulo(): void
    {
        $email = 'sem-celular-'.self::uid().'@teste.local';
        $agent = AcessoAgent::guest($this);
        $challenge = $agent->post('/auth/signup', ['name' => 'Pessoa Sem Celular', 'officeName' => 'Escritório '.self::uid(), 'email' => $email, 'password' => 'Senha-Bem-Segura-2026!']);
        $challenge->assertStatus(201)->assertJsonPath('phone', null);
        $agent->post('/auth/signup/verify', ['token' => $challenge->json('token'), 'code' => $this->codigoEnviado($email, 'signup-verification')])
            ->assertOk()->assertJsonPath('redirectTo', '/app/workspace');
        $me = $agent->get('/auth/me')->assertOk();
        $me->assertJsonPath('user.phone', null)->assertJsonPath('user.phoneVerifiedAt', null);
        $user = User::admin()->where('email', $email)->firstOrFail();
        $this->assertNull($user->phone);
        $this->assertSame('TRIAL', $me->json('tenant.status'));
        // O celular chega depois pela rota de Meu perfil, sem passar pelo cadastro.
        $agent->put('/auth/phone', ['phone' => '(45) 99999-1234'])->assertOk()->assertJsonPath('phone', '45999991234');
        $this->assertSame('45999991234', User::admin()->where('email', $email)->value('phone'));
    }

    public function test_email_existente_e_convidado_nao_aceito_assumindo_identidade(): void
    {
        ['email' => $email] = $this->escritorio();
        AcessoAgent::guest($this)->post('/auth/signup', ['name' => 'Pessoa', 'email' => $email, 'phone' => '45999991234', 'password' => 'Senha-2026!'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Este e-mail já possui cadastro. Entre com sua senha.');

        // Pré-registro por convite de terceiro: o e-mail comprovado no cadastro assume a identidade e os convites seguem pendentes.
        $office = $this->escritorio();
        $invited = 'pre-'.self::uid().'@teste.local';
        $office['agent']->post('/office/members', ['name' => 'Pré Registrado', 'email' => $invited, 'profile' => 'COLLABORATOR'])->assertStatus(201);
        $this->limparLimites();
        ['agent' => $agent, 'token' => $token] = $this->iniciar(['email' => $invited]);
        $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $this->codigoEnviado($invited, 'signup-verification')])->assertOk();
        $user = User::admin()->where('email', $invited)->firstOrFail();
        $this->assertStringStartsWith('$argon2id$', $user->passwordHash);
        $this->assertSame(1, Tenant::admin()->where('ownerUserId', $user->id)->count());
        $this->assertSame('INVITED', Membership::admin()->where('userId', $user->id)->where('tenantId', $office['tenant']->id)->value('status'));
    }

    public function test_avaliacao_desativada_usa_oferta_gratuita_ou_deixa_aguardando_plano(): void
    {
        $settings = app(SettingsService::class);
        $fallback = 'FREE_'.strtoupper(self::uid());
        Database::connection('admin')->beginTransaction();
        try {
            $plan = Plan::admin()->create(['code' => $fallback, 'name' => 'Gratuito', 'maxUsers' => 1, 'monitoredLawsuits' => 0, 'publicationNames' => 0, 'features' => new \stdClass]);
            PlanPrice::admin()->create(['planId' => $plan->id, 'cycle' => 'MONTHLY', 'value' => '0']);
            $settings->set('signup.trialEnabled', false);
            $settings->set('billing.general', ['trialFallbackPlanCode' => $fallback]);
            $this->limparLimites();
            ['agent' => $agent, 'input' => $input, 'token' => $token] = $this->iniciar();
            $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $this->codigoEnviado($input['email'], 'signup-verification')])->assertOk();
            $tenant = Tenant::admin()->where('name', $input['officeName'])->firstOrFail();
            $this->assertSame('ACTIVE', $tenant->status);
            $this->assertNull($tenant->trialEndsAt);
            $this->assertSame($plan->id, Subscription::admin()->where('tenantId', $tenant->id)->value('planId'));

            GlobalSetting::admin()->where('key', 'billing.general')->delete();
            $settings->invalidate('billing.general');
            $this->limparLimites();
            ['agent' => $agent2, 'input' => $input2, 'token' => $token2] = $this->iniciar();
            $agent2->post('/auth/signup/verify', ['token' => $token2, 'code' => $this->codigoEnviado($input2['email'], 'signup-verification')])->assertOk();
            $sem = Tenant::admin()->where('name', $input2['officeName'])->firstOrFail();
            $this->assertSame('TRIAL', $sem->status);
            $this->assertEqualsWithDelta(0, $sem->trialEndsAt->getTimestamp() - time(), 5);
        } finally {
            Database::connection('admin')->rollBack();
            $settings->invalidate('signup.trialEnabled', 'billing.general');
        }
    }

    public function test_sessao_criada_e_cookie_na_confirmacao(): void
    {
        ['agent' => $agent, 'input' => $input, 'token' => $token] = $this->iniciar();
        $r = $agent->post('/auth/signup/verify', ['token' => $token, 'code' => $this->codigoEnviado($input['email'], 'signup-verification')]);
        $r->assertOk();
        $user = User::admin()->where('email', $input['email'])->firstOrFail();
        $this->assertSame(1, Session::admin()->where('userId', $user->id)->count());
        $this->assertArrayHasKey('orvya_sid', $agent->cookies);
        $this->assertSame($user->id, Session::admin()->find(Crypto::sha256($agent->cookies['orvya_sid']))->userId);
        $this->assertSame('tenant.signup', AuditLog::admin()->where('entityId', Membership::admin()->where('userId', $user->id)->value('tenantId'))->where('action', 'tenant.signup')->value('action'));
    }
}
