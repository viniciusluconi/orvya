<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Services\RateLimitService;
use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\PendingSignup;
use App\Models\Session;
use App\Models\Team;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Auth\AuthService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Bloqueios de sessão e login com processos de verdade (auth-session-locks do original): um servidor `php -S`
 * atende as requisições e o teste confere em `pg_locks` quem espera por quem antes de liberar.
 */
class AcessoConcorrenciaTest extends TestCase
{
    use AcessoFixtures;
    use ConcorrenciaReal;
    use SmsMaisFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        foreach (['signup:ip:', 'signup:verify:'] as $prefix) {
            app(RateLimitService::class)->resetPrefix($prefix);
        }
        $this->startServer();
    }

    protected function tearDown(): void
    {
        $this->stopServer();
        parent::tearDown();
    }

    public function test_falhas_de_login_simultaneas_nao_perdem_contagem(): void
    {
        ['user' => $user, 'email' => $email] = $this->escritorio();
        User::admin()->where('id', $user->id)->update(['failedLoginCount' => 3]);
        $this->hold('SELECT id FROM "User" WHERE id = ? FOR UPDATE', [$user->id]);
        // As três falhas param na identidade travada (lockIdentity), uma atrás da outra.
        for ($i = 0; $i < 3; $i++) {
            $this->fire($this->request(null, 'POST', '/auth/login', ['email' => $email, 'password' => 'senha-errada-'.$i]));
        }
        $this->assertSame(3, $this->blockedBehindHolder());
        $this->release();
        $this->assertSame([401, 401, 401], self::statuses($this->finish()));
        $saved = User::admin()->findOrFail($user->id);
        // 3 + 3 = 6 falhas: o bloqueio progressivo está no segundo degrau (5 min).
        $this->assertSame(6, $saved->failedLoginCount);
        $this->assertNotNull($saved->lockedUntil);
        $this->assertEqualsWithDelta(now()->addMinutes(5)->getTimestamp(), $saved->lockedUntil->getTimestamp(), 30);
    }

    public function test_convites_simultaneos_disputam_a_ultima_vaga_do_plano(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $tenant->update(['customLimits' => ['maxUsers' => ['value' => 2]]]);
        $client = $this->clientFor($user->id, $tenant->id);
        $invite = fn (string $tag) => $this->request($client, 'POST', '/office/members', ['name' => "Convidado $tag", 'email' => "vaga-$tag-".self::uid().'@teste.local', 'profile' => 'COLLABORATOR']);
        // O teste trava a linha do escritório: o primeiro convite pega o bloqueio dos vínculos e para no INSERT
        // (a FK de Membership pede FOR KEY SHARE no Tenant); o segundo espera o bloqueio consultivo do primeiro.
        $this->hold('SELECT id FROM "Tenant" WHERE id = ? FOR UPDATE', [$tenant->id]);
        $first = $this->fire($invite('a'));
        $this->fire($invite('b'), blockedBy: $first, lockType: 'advisory');
        $this->release();
        $responses = $this->finish();
        $this->assertSame([201, 402], self::statuses($responses));
        $refused = array_values(array_filter($responses, static fn ($r) => $r['status'] === 402))[0];
        $this->assertSame('PLAN_LIMIT_REACHED', $refused['body']['error']['code']);
        $this->assertSame(2, Membership::admin()->where('tenantId', $tenant->id)->whereIn('status', ['ACTIVE', 'INVITED'])->count());
    }

    public function test_convites_simultaneos_do_mesmo_email_criam_um_unico_vinculo(): void
    {
        ['tenant' => $tenant, 'user' => $owner] = $this->escritorio();
        $client = $this->clientFor($owner->id, $tenant->id);
        $email = 'mesmo-'.self::uid().'@teste.local';
        $invite = fn () => $this->request($client, 'POST', '/office/members', ['name' => 'Mesmo Nome', 'email' => $email, 'profile' => 'COLLABORATOR']);
        $this->holdAdvisory('signup-email:'.$email);
        $this->fire($invite(), lockType: 'advisory');
        $this->fire($invite(), lockType: 'advisory');
        $this->release();
        $responses = $this->finish();
        $this->assertSame([201, 422], self::statuses($responses), json_encode($responses));
        $user = User::admin()->where('email', $email)->sole();
        $this->assertSame(1, Membership::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->count());
    }

    public function test_reenvio_nao_grava_token_depois_do_aceite(): void
    {
        ['tenant' => $tenant, 'user' => $owner] = $this->escritorio();
        $subject = $this->escritorio();
        ['membership' => $member] = $this->conviteDe($tenant->id, $subject['user']->id);
        $client = $this->clientFor($owner->id, $tenant->id);
        $this->hold('SELECT id FROM "Membership" WHERE id = ? FOR UPDATE', [$member->id]);
        $this->fire($this->request($client, 'POST', "/office/members/{$member->id}/resend-invite", []), lockType: 'transactionid');
        $member->update(['status' => 'ACTIVE', 'acceptedAt' => now(), 'inviteTokenHash' => null, 'inviteExpiresAt' => null]);
        $this->release();
        [$response] = $this->finish();
        $this->assertSame('NOT_INVITED', $response['body']['error']['code'] ?? null);
        $this->assertNull($member->fresh()->inviteTokenHash);
    }

    public function test_confirmacoes_simultaneas_do_mesmo_codigo_de_login_abrem_uma_sessao(): void
    {
        ['user' => $user, 'email' => $email] = $this->escritorio();
        // O código vai por SMS para o celular confirmado. O SMS+ (simulado neste processo) fica ligado só durante o
        // pedido: os outros processos leem o banco gravado, sem transação que isole a configuração.
        User::admin()->where('id', $user->id)->update(['phone' => self::celular(), 'phoneVerifiedAt' => now()]);
        $this->registrarFakeSms();
        $this->ligarSms();
        try {
            $sent = AcessoAgent::guest($this)->post('/auth/login/code', ['email' => $email]);
            $sent->assertOk();
        } finally {
            $this->desligarSms();
        }
        $token = (string) $sent->json('token');
        $code = $this->codigoSms();
        $before = Session::admin()->where('userId', $user->id)->count();
        // Ordem do original: identidade (User) e depois o desafio. O teste segura o desafio; a primeira confirmação
        // trava a identidade e espera o desafio; a segunda espera a identidade travada pela primeira.
        $this->hold('SELECT id FROM "LoginChallenge" WHERE "tokenHash" = ? FOR UPDATE', [Crypto::sha256($token)]);
        $verify = fn () => $this->request(null, 'POST', '/auth/login/code/verify', ['token' => $token, 'code' => $code, 'remember' => false]);
        $first = $this->fire($verify());
        $this->fire($verify(), blockedBy: $first, lockType: 'transactionid');
        $this->release();
        $responses = $this->finish();
        $this->assertSame([200, 422], self::statuses($responses));
        $refused = array_values(array_filter($responses, static fn ($r) => $r['status'] === 422))[0];
        $this->assertSame('LOGIN_CODE_INVALID', $refused['body']['error']['code']);
        $this->assertSame($before + 1, Session::admin()->where('userId', $user->id)->count());
    }

    public function test_confirmacoes_simultaneas_do_mesmo_codigo_de_cadastro_criam_um_escritorio(): void
    {
        $email = 'corrida-'.self::uid().'@teste.local';
        $guest = AcessoAgent::guest($this);
        $created = $guest->post('/auth/signup', ['name' => 'Pessoa Concorrente', 'officeName' => 'Escritório da corrida '.self::uid(), 'email' => $email, 'phone' => '45999991234', 'password' => 'Senha-Bem-Segura-2026!', 'attribution' => ['sources' => ['OTHER'], 'other' => 'Teste']]);
        $created->assertStatus(201);
        $token = (string) $created->json('token');
        $code = $this->codigoEnviado($email, 'signup-verification');
        // O teste segura o bloqueio do e-mail; a primeira confirmação trava o pré-cadastro e espera esse bloqueio;
        // a segunda espera o pré-cadastro travado pela primeira.
        $this->holdAdvisory('signup-email:'.$email);
        $verify = fn () => $this->request(null, 'POST', '/auth/signup/verify', ['token' => $token, 'code' => $code]);
        $first = $this->fire($verify(), lockType: 'advisory');
        $this->fire($verify(), blockedBy: $first, lockType: 'transactionid');
        $this->release();
        $responses = $this->finish();
        $this->assertSame([200, 200], self::statuses($responses), json_encode($responses));
        $users = User::admin()->where('email', $email)->get();
        $this->assertCount(1, $users);
        $this->assertSame(1, Tenant::admin()->where('ownerUserId', $users[0]->id)->count());
        $pending = PendingSignup::admin()->where('tokenHash', Crypto::sha256($token))->firstOrFail();
        $this->assertSame($users[0]->id, $pending->completedUserId);
        // Uma das respostas abriu a sessão; a outra só confirma o cadastro já concluído.
        $this->assertEqualsCanonicalizing(['/app/workspace', '/login?signup=confirmed'], array_map(static fn ($r) => $r['body']['redirectTo'] ?? null, $responses));
        $this->assertSame(1, Session::admin()->where('userId', $users[0]->id)->count());
    }

    public function test_desativar_usuario_e_login_simultaneos_nao_deixam_sessao_aberta(): void
    {
        ['user' => $user, 'email' => $email] = $this->escritorio();
        $sa = $this->createSuperAdmin();
        $this->hold('SELECT id FROM "User" WHERE id = ? FOR UPDATE', [$user->id]);
        // A desativação entra primeiro e para no UPDATE da identidade; o login, que já conferiu a senha e viu a conta
        // ativa, para em lockIdentity (startSession), atrás dela. Ao liberar, ele relê a identidade já desativada.
        $this->fire($this->request($sa['client'], 'PATCH', "/superadmin/users/{$user->id}", ['isActive' => false]));
        $this->fire($this->request(null, 'POST', '/auth/login', ['email' => $email, 'password' => self::PASSWORD]));
        $this->release();
        [$deactivate, $login] = $this->finish();
        $this->assertSame(200, $deactivate['status'], json_encode($deactivate['body']));
        $this->assertSame(401, $login['status'], json_encode($login['body']));
        $this->assertFalse(User::admin()->findOrFail($user->id)->isActive);
        // Nenhuma sessão do usuário desativado continua aberta.
        $this->assertSame(0, Session::admin()->where('userId', $user->id)->whereNull('revokedAt')->count());
    }

    public function test_equipes_simultaneas_com_o_mesmo_nome_criam_uma_so(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $client = $this->clientFor($user->id, $tenant->id);
        $name = 'Equipe da corrida '.self::uid();
        $create = fn (string $case) => $this->request($client, 'POST', '/office/teams', ['name' => $case === 'upper' ? mb_strtoupper($name) : $name, 'memberIds' => [$user->id]]);
        // O teste segura o bloqueio das equipes do escritório: as duas criações (o nome não distingue maiúsculas) esperam
        // nele, com a conferência do nome ainda por fazer.
        $this->holdAdvisory($tenant->id.':teams');
        $this->fire($create('lower'), lockType: 'advisory');
        $this->fire($create('upper'), lockType: 'advisory');
        $this->release();
        $responses = $this->finish();
        $this->assertSame([201, 422], self::statuses($responses), json_encode($responses));
        $refused = array_values(array_filter($responses, static fn ($r) => $r['status'] === 422))[0];
        $this->assertSame('name', $refused['body']['error']['details']['fieldErrors'][0]['path']);
        $this->assertSame(1, Team::admin()->where('tenantId', $tenant->id)->where('name', 'ilike', $name)->count());
    }

    /** O teste faz o papel da exclusão do contato (ContactsService::remove): grava `deletedAt` e desativa os acessos dele. */
    private function excluirContatoNaTransacaoDoTeste(string $contactId): void
    {
        Db::admin()->update('UPDATE "Contact" SET "deletedAt" = now() WHERE id = ?', [$contactId]);
        Db::admin()->update('UPDATE "Membership" SET status = \'INACTIVE\', "inviteTokenHash" = NULL, "inviteExpiresAt" = NULL WHERE "contactId" = ? AND "isCustomerPortal"', [$contactId]);
    }

    public function test_reativar_o_portal_durante_a_exclusao_do_contato_nao_devolve_o_acesso(): void
    {
        ['tenant' => $tenant, 'user' => $user, 'agent' => $agent] = $this->escritorio();
        $contact = $agent->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente Portal '.self::uid(), 'isClient' => true])->assertStatus(201)->json('id');
        $portal = User::admin()->create(['email' => 'portal-'.self::uid().'@teste.local', 'name' => 'Cliente '.self::uid(), 'passwordHash' => AuthService::hashPassword(self::PASSWORD), 'passwordChangedAt' => Carbon::now()]);
        // Acesso aceito e depois desativado pelo escritório: a reativação é permitida enquanto o contato existe.
        $access = Membership::admin()->create(['tenantId' => $tenant->id, 'userId' => $portal->id, 'profile' => 'COLLABORATOR', 'isCustomerPortal' => true, 'contactId' => $contact, 'status' => 'INACTIVE', 'acceptedAt' => Carbon::now()]);
        $client = $this->clientFor($user->id, $tenant->id);
        // A exclusão trava o contato; a reativação, que já pegou o bloqueio dos vínculos, espera a linha do contato.
        $this->hold('SELECT id FROM "Contact" WHERE id = ? FOR UPDATE', [$contact]);
        $this->fire($this->request($client, 'PATCH', "/office/portal-clients/{$access->id}", ['status' => 'ACTIVE']), lockType: 'transactionid');
        $this->excluirContatoNaTransacaoDoTeste($contact);
        $this->release();
        [$reactivate] = $this->finish();
        $this->assertSame(422, $reactivate['status'], json_encode($reactivate['body']));
        $this->assertSame('PORTAL_CONTACT_REMOVED', $reactivate['body']['error']['code']);
        $this->assertSame('INACTIVE', Membership::admin()->findOrFail($access->id)->status);
    }

    public function test_convite_do_portal_durante_a_exclusao_do_contato_e_recusado(): void
    {
        ['tenant' => $tenant, 'user' => $user, 'agent' => $agent] = $this->escritorio();
        $contact = $agent->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente Portal '.self::uid(), 'isClient' => true])->assertStatus(201)->json('id');
        $client = $this->clientFor($user->id, $tenant->id);
        // O convite confere o contato antes; sob o bloqueio dos vínculos, relê a linha e espera a exclusão em andamento.
        $this->hold('SELECT id FROM "Contact" WHERE id = ? FOR UPDATE', [$contact]);
        $this->fire($this->request($client, 'POST', '/office/portal-clients', ['contactId' => $contact, 'email' => 'portal-'.self::uid().'@teste.local']), lockType: 'transactionid');
        $this->excluirContatoNaTransacaoDoTeste($contact);
        $this->release();
        [$invite] = $this->finish();
        $this->assertSame(422, $invite['status'], json_encode($invite['body']));
        $this->assertSame('contactId', $invite['body']['error']['details']['fieldErrors'][0]['path']);
        $this->assertSame(0, Membership::admin()->where('tenantId', $tenant->id)->where('contactId', $contact)->count());
    }
}
