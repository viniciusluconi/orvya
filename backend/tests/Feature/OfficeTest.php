<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Services\AuditService;
use App\Core\Services\SessionService;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Core\Support\MemberRemoval;
use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\AuditLog;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Expense;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\Session;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Event;
use Tests\TestCase;

class OfficeTest extends TestCase
{
    use AcessoFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        app(StorageService::class)->ensureBucket();
    }

    private static function convite(string $email, string $name, array $extra = []): array
    {
        return $extra + ['email' => $email, 'name' => $name, 'profile' => 'AUTONOMOUS_LAWYER', 'isAdmin' => false, 'canAccessFinancial' => false, 'canAccessHonoraries' => false];
    }

    /** Instale antes da primeira requisição às rotas do escritório: o controller fica guardado na rota durante o teste. */
    private function auditoriaIndisponivel(): void
    {
        $this->mock(AuditService::class, static fn ($audit) => $audit->shouldReceive('log')->andThrow(new \RuntimeException('auditoria indisponível')));
    }

    public function test_dados_do_escritorio_validacao_e_permissao(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $client->get('/office')->assertOk()->assertJsonPath('id', $tenant->id);
        $name = 'Silva & Associados '.self::uid();
        $put = $client->put('/office', [
            'name' => $name, 'document' => '11.222.333/0001-81', 'oabNumber' => 'SP 123.456', 'ccm' => '123', 'email' => 'contato@silva.adv.br', 'website' => 'silva.adv.br',
            'address' => ['type' => 'BUSINESS', 'zipCode' => '01310-100', 'street' => 'Av. Paulista', 'number' => '1000', 'district' => 'Bela Vista', 'city' => 'São Paulo', 'state' => 'SP', 'country' => 'Brasil'],
            'practiceAreas' => ['Cível', 'Trabalhista'],
        ]);
        $put->assertOk()->assertJsonPath('name', $name)->assertJsonPath('document', '11222333000181');
        $this->assertSame(['Cível', 'Trabalhista'], $put->json('practiceAreas'));
        $this->assertSame('Av. Paulista', $put->json('address.street'));
        $this->assertArrayNotHasKey('storageUsedBytes', $put->json());
        $bad = $client->put('/office', ['name' => '', 'document' => '123']);
        $bad->assertStatus(422);
        $this->assertEqualsCanonicalizing(['name', 'document'], array_column($bad->json('error.details.fieldErrors'), 'path'));
        $lawyer = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER');
        $lawyer['agent']->get('/office')->assertStatus(403);
        $lawyer['agent']->put('/office', ['name' => 'X escritório'])->assertStatus(403);
        $this->assertNotNull(AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'office.update')->first());
        // E-mail vazio limpa o campo; endereço ausente remove o endereço.
        $client->put('/office', ['name' => $name, 'email' => ''])->assertOk()->assertJsonPath('email', null)->assertJsonPath('address', null);
    }

    public function test_dados_de_faturamento_com_impostos_e_proxima_fatura(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $client->get('/office/billing-settings')->assertOk()->assertJsonCount(2, 'taxes');
        $put = $client->put('/office/billing-settings', [
            'nextInvoiceNumber' => 10, 'serviceType' => 'Consultoria jurídica', 'notes' => 'Pagamento via PIX', 'simplesNacional' => true,
            'taxes' => [['name' => 'PCC', 'pct' => 4.65, 'minRetention' => 10], ['name' => 'IRRF', 'pct' => 1.5, 'minRetention' => 10], ['name' => 'ISS', 'pct' => 5, 'minRetention' => 0]],
        ]);
        $put->assertOk()->assertJsonPath('nextInvoiceNumber', 10)->assertJsonCount(3, 'taxes');
        $client->put('/office/billing-settings', ['nextInvoiceNumber' => 11, 'taxes' => [], 'simplesNacional' => false])
            ->assertOk()->assertJsonPath('nextInvoiceNumber', 11)->assertJsonPath('serviceType', 'Consultoria jurídica')->assertJsonPath('notes', 'Pagamento via PIX');
        $client->put('/office/billing-settings', ['nextInvoiceNumber' => 0, 'taxes' => [['name' => '', 'pct' => 200, 'minRetention' => 1]]])->assertStatus(422);
        Bill::admin()->create(['tenantId' => $tenant->id, 'number' => 20, 'clientId' => Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Cliente', 'createdById' => User::admin()->where('id', Tenant::admin()->find($tenant->id)->ownerUserId)->value('id')])->id, 'issueDate' => Carbon::now(), 'dueDate' => Carbon::now(), 'grossValue' => '0', 'taxes' => [], 'netValue' => '0', 'status' => 'OPEN']);
        $client->put('/office/billing-settings', ['nextInvoiceNumber' => 20, 'taxes' => []])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Já existe a fatura nº 20. Informe um número maior.');
        $this->assertNotNull(AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'office.billing.update')->first());
    }

    public function test_uso_do_plano_traz_vagas_de_usuario(): void
    {
        ['agent' => $client] = $this->escritorio();
        $r = $client->get('/office/usage')->assertOk();
        $this->assertSame(1, $r->json('seats.used'));
        $this->assertSame($r->json('seats.max') - 1, $r->json('seats.available'));
        $this->assertSame('INTERNO', $r->json('limits.planCode'));
    }

    public function test_convida_reenvia_aceita_e_entra_com_o_perfil_escolhido(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $email = 'convidado-'.self::uid().'@teste.local';
        $r = $client->post('/office/members', ['name' => 'Ana Convidada', 'email' => $email, 'profile' => 'SUPERVISED_LAWYER', 'isAdmin' => false, 'canAccessFinancial' => true, 'canAccessHonoraries' => false]);
        $r->assertStatus(201)->assertJsonPath('status', 'INVITED');
        $token = $this->tokenDeConvite($email);
        $this->assertContains($email, array_column($client->get('/office/members')->json(), 'email'));
        $client->post('/office/members/'.$r->json('id').'/resend-invite')->assertOk()->assertJsonPath('ok', true);
        $token2 = $this->tokenDeConvite($email);
        $this->assertNotSame($token, $token2);
        $agent = AcessoAgent::guest($this);
        $agent->post('/auth/accept-invite', ['token' => $token2, 'name' => 'Ana Convidada', 'password' => 'Senha-Convidada-2026!'])->assertOk();
        $me = $agent->get('/auth/me')->json();
        $this->assertSame($tenant->id, $me['tenant']['id']);
        $this->assertSame('SUPERVISED_LAWYER', $me['membership']['profile']);
        $this->assertTrue($me['membership']['canAccessFinancial']);
        $this->assertNotNull(AuditLog::admin()->where('entityId', $r->json('id'))->where('action', 'membership.invite')->first());
    }

    public function test_colaborador_nao_pode_ser_admin_e_email_duplicado(): void
    {
        ['agent' => $client, 'email' => $email] = $this->escritorio();
        $r = $client->post('/office/members', ['name' => 'Fulano', 'email' => 'c-'.self::uid().'@teste.local', 'profile' => 'COLLABORATOR', 'isAdmin' => true]);
        $r->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'isAdmin');
        $client->post('/office/members', ['name' => 'Eu', 'email' => $email, 'profile' => 'COORDINATOR'])->assertStatus(422);
        $client->post('/office/members', ['name' => '', 'email' => 'x', 'profile' => 'X'])->assertStatus(422);
    }

    public function test_limite_de_usuarios_do_plano_responde_402(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $tenant->update(['customLimits' => ['maxUsers' => ['value' => 1]]]);
        $r = $client->post('/office/members', ['name' => 'Sem vaga', 'email' => 'sv-'.self::uid().'@teste.local', 'profile' => 'COORDINATOR']);
        $r->assertStatus(402)->assertJsonPath('error.code', 'PLAN_LIMIT_REACHED');
        $this->assertStringContainsString('limite de usuários', $r->json('error.message'));
    }

    public function test_editar_perfil_flags_desativar_reativar_e_ultimo_admin(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $lawyer = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER');
        $members = $client->get('/office/members')->json();
        $mine = collect($members)->firstWhere('userId', $user->id);
        $theirs = collect($members)->firstWhere('userId', $lawyer['user']->id);
        $client->patch("/office/members/{$mine['id']}", ['isAdmin' => false])->assertStatus(422)->assertJsonPath('error.code', 'LAST_ADMIN');
        $p = $client->patch("/office/members/{$theirs['id']}", ['profile' => 'COLLABORATOR', 'canAccessHonoraries' => true]);
        $p->assertOk()->assertJsonPath('profile', 'COLLABORATOR')->assertJsonPath('isAdmin', false)->assertJsonPath('canAccessHonoraries', true);
        $client->patch("/office/members/{$theirs['id']}", ['profile' => 'COLLABORATOR', 'isAdmin' => true])->assertStatus(422);
        $lawyer['agent']->get('/contacts')->assertOk();
        $client->patch("/office/members/{$theirs['id']}", ['status' => 'INACTIVE'])->assertOk();
        $lawyer['agent']->get('/contacts')->assertStatus(401);
        $this->assertNotContains($theirs['id'], array_column($client->get('/office/members?activeOnly=true')->json(), 'id'));
        $client->patch("/office/members/{$theirs['id']}", ['status' => 'ACTIVE'])->assertOk()->assertJsonPath('status', 'ACTIVE');
        AcessoAgent::guest($this)->login($lawyer['email'])->assertOk();
        $this->assertSame('membership.deactivate', AuditLog::admin()->where('entityId', $theirs['id'])->where('action', 'like', 'membership.%')->orderBy('createdAt')->get()->pluck('action')->filter(static fn ($a) => $a === 'membership.deactivate')->first());
    }

    public function test_nao_admin_recebe_403_e_membro_de_outro_escritorio_404(): void
    {
        $a = $this->escritorio();
        $b = $this->escritorio();
        $coord = $this->membro($a['tenant']->id, 'COORDINATOR');
        $coord['agent']->get('/office/members')->assertStatus(403);
        $coord['agent']->post('/office/members', ['name' => 'X', 'email' => 'x-'.self::uid().'@teste.local', 'profile' => 'COORDINATOR'])->assertStatus(403);
        $bMembers = $b['agent']->get('/office/members')->json();
        $a['agent']->patch("/office/members/{$bMembers[0]['id']}", ['canAccessFinancial' => false])->assertStatus(404);
        $a['agent']->post("/office/members/{$bMembers[0]['id']}/resend-invite")->assertStatus(404);
    }

    public function test_administrador_nao_desativa_o_proprio_acesso(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $co = $this->membro($tenant->id, 'COORDINATOR', ['isAdmin' => true]);
        $mine = collect($co['agent']->get('/office/members')->json())->firstWhere('userId', $co['user']->id);
        $this->assertTrue($mine['isMe']);
        $co['agent']->patch("/office/members/{$mine['id']}", ['status' => 'INACTIVE'])->assertStatus(422)->assertJsonPath('error.code', 'SELF_DEACTIVATE');
        // A rota dos clientes do portal passa pela mesma regra.
        $co['agent']->patch("/office/portal-clients/{$mine['id']}", ['status' => 'INACTIVE'])->assertStatus(422)->assertJsonPath('error.code', 'SELF_DEACTIVATE');
        $this->assertSame('ACTIVE', Membership::admin()->find($mine['id'])->status);
        $co['agent']->get('/auth/me')->assertOk();
        // Os demais ajustes do próprio vínculo seguem permitidos, e outro administrador desativa normalmente.
        $co['agent']->patch("/office/members/{$mine['id']}", ['canAccessFinancial' => true])->assertOk()->assertJsonPath('canAccessFinancial', true);
        $client->patch("/office/members/{$mine['id']}", ['status' => 'INACTIVE'])->assertOk()->assertJsonPath('status', 'INACTIVE');
        $co['agent']->get('/auth/me')->assertStatus(401);
    }

    public function test_ultimo_admin_nao_conta_administrador_com_a_conta_desativada(): void
    {
        ['tenant' => $tenant, 'user' => $owner] = $this->escritorio();
        Tenant::admin()->where('id', $tenant->id)->update(['ownerUserId' => null]);
        // O outro administrador existe no escritório, mas a conta dele foi desativada na plataforma: não consegue entrar.
        User::admin()->where('id', $owner->id)->update(['isActive' => false]);
        $co = $this->membro($tenant->id, 'COORDINATOR', ['isAdmin' => true]);
        $mine = collect($co['agent']->get('/office/members')->json())->firstWhere('userId', $co['user']->id);
        foreach ([['isAdmin' => false], ['profile' => 'COLLABORATOR']] as $body) {
            $co['agent']->patch("/office/members/{$mine['id']}", $body)->assertStatus(422)->assertJsonPath('error.code', 'LAST_ADMIN');
        }
        $this->assertTrue(Membership::admin()->find($mine['id'])->isAdmin);
        // Com a conta reativada, ele volta a contar e o rebaixamento passa.
        User::admin()->where('id', $owner->id)->update(['isActive' => true]);
        $co['agent']->patch("/office/members/{$mine['id']}", ['isAdmin' => false])->assertOk()->assertJsonPath('isAdmin', false);
    }

    public function test_ultimo_coordenador_e_protegido_mesmo_com_outro_administrador(): void
    {
        ['tenant' => $tenant, 'user' => $owner, 'agent' => $agent] = $this->escritorio();
        $co = $this->membro($tenant->id, 'COORDINATOR');
        $id = Membership::admin()->where('tenantId', $tenant->id)->where('userId', $co['user']->id)->value('id');
        $mine = Membership::admin()->where('tenantId', $tenant->id)->where('userId', $owner->id)->value('id');
        $agent->patch("/office/members/$mine", ['profile' => 'AUTONOMOUS_LAWYER'])->assertOk();
        foreach ([['status' => 'INACTIVE'], ['profile' => 'SUPERVISED_LAWYER']] as $body) {
            $agent->patch("/office/members/$id", $body)->assertStatus(422)->assertJsonPath('error.code', 'LAST_COORDINATOR');
        }
        $agent->del("/office/members/$id")->assertStatus(422)->assertJsonPath('error.code', 'LAST_COORDINATOR');
        $co['agent']->get('/auth/me')->assertOk()->assertJsonPath('membership.profile', 'COORDINATOR');
        $agent->patch("/office/members/$mine", ['profile' => 'COORDINATOR'])->assertOk();
        $agent->del("/office/members/$id")->assertOk();
    }

    public function test_coadministrador_nao_desativa_nem_rebaixa_o_titular(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $co = $this->membro($tenant->id, 'COORDINATOR', ['isAdmin' => true]);
        $owner = collect($client->get('/office/members')->json())->firstWhere('userId', $user->id);
        foreach ([['status' => 'INACTIVE'], ['isAdmin' => false], ['profile' => 'COLLABORATOR']] as $body) {
            $co['agent']->patch("/office/members/{$owner['id']}", $body)->assertStatus(422)->assertJsonPath('error.code', 'OWNER_PROTECTED');
        }
        $co['agent']->patch("/office/members/{$owner['id']}", ['canAccessFinancial' => false])->assertOk();
        $client->get('/auth/me')->assertOk();
    }

    public function test_convite_cancelado_nao_vira_vinculo_sem_aceite_e_reenvio_volta_a_pendente(): void
    {
        $a = $this->escritorio();
        $b = $this->escritorio();
        $invited = $a['agent']->post('/office/members', self::convite($b['email'], 'Nome Digitado'));
        $invited->assertStatus(201);
        $id = $invited->json('id');
        $a['agent']->patch("/office/members/$id", ['status' => 'INACTIVE'])->assertOk();
        $forced = $a['agent']->patch("/office/members/$id", ['status' => 'ACTIVE']);
        $forced->assertStatus(422)->assertJsonPath('error.code', 'INVITE_NOT_ACCEPTED');
        $a['agent']->post("/office/members/$id/resend-invite")->assertOk();
        $this->assertSame('INVITED', Membership::admin()->find($id)->status);
        $a['agent']->patch("/office/members/$id", ['status' => 'ACTIVE'])->assertStatus(422)->assertJsonPath('error.code', 'INVITE_PENDING');
    }

    public function test_convite_pendente_segue_localizavel_pelo_email_na_busca(): void
    {
        ['agent' => $client] = $this->escritorio();
        $email = 'convidado-'.self::uid().'@teste.local';
        $client->post('/office/members', self::convite($email, 'Pessoa Convidada'))->assertStatus(201);
        $found = $client->get('/office/members?q='.urlencode(explode('@', $email)[0]))->json();
        $this->assertSame([[$email, 'INVITED']], array_map(static fn ($m) => [$m['email'], $m['status']], $found));
        $this->assertCount(1, $client->get('/office/members?q='.urlencode('Pessoa Convidada'))->json());
    }

    public function test_resposta_lista_busca_e_equipe_nao_revelam_a_identidade_de_quem_nao_aceitou(): void
    {
        $a = $this->escritorio();
        $b = $this->escritorio();
        $secret = 'Identidade '.self::uid();
        User::admin()->where('id', $b['user']->id)->update(['name' => $secret, 'lastLoginAt' => Carbon::now()]);
        $invited = $a['agent']->post('/office/members', self::convite($b['email'], 'Nome Digitado'));
        $this->assertSame('Nome Digitado', $invited->json('name'));
        $this->assertNull($invited->json('lastLoginAt'));
        $team = $a['agent']->post('/office/teams', ['name' => 'Equipe '.self::uid(), 'memberIds' => [$b['user']->id]]);
        $this->assertStringNotContainsString($secret, $team->getContent());
        $a['agent']->patch('/office/members/'.$invited->json('id'), ['status' => 'INACTIVE']);
        foreach (['/office/members', '/office/members?q='.urlencode($secret), '/office/teams'] as $path) {
            $r = $a['agent']->get($path)->assertOk();
            $this->assertStringNotContainsString($secret, $r->getContent());
        }
        // A foto existe e aparece no escritório em que a pessoa é membro; o convite sem aceite não dá acesso a ela.
        $photo = "platform/avatars/{$b['user']->id}/foto.png";
        app(StorageService::class)->put($photo, 'png', 'image/png');
        User::admin()->where('id', $b['user']->id)->update(['photoKey' => $photo]);
        $b['agent']->get("/users/{$b['user']->id}/photo")->assertOk();
        $a['agent']->get("/users/{$b['user']->id}/photo")->assertStatus(404);
    }

    public function test_cliente_do_portal_convite_a_partir_de_um_contato(): void
    {
        ['agent' => $client] = $this->escritorio();
        $contact = $client->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente Portal '.self::uid(), 'isClient' => true]);
        $email = 'portal-'.self::uid().'@teste.local';
        $r = $client->post('/office/portal-clients', ['contactId' => $contact->json('id'), 'email' => $email]);
        $r->assertStatus(201)->assertJsonPath('isCustomerPortal', true);
        $this->assertSame($contact->json('name'), $client->get('/office/portal-clients')->json('0.contactName'));
        $client->post('/office/portal-clients', ['contactId' => $contact->json('id'), 'email' => 'o-'.self::uid().'@teste.local'])->assertStatus(422);
        // Vagas de usuário não consomem com clientes do portal.
        $client->get('/office/usage')->assertJsonPath('seats.used', 1);
        $mail = $this->ultimoEmail($email, 'portal.invite');
        $this->assertStringContainsString('Acesso ao Portal do Cliente', $mail->subject);
        $client->patch('/office/portal-clients/'.$r->json('id'), ['status' => 'INACTIVE'])->assertOk()->assertJsonPath('status', 'INACTIVE');
        $client->patch('/office/portal-clients/'.$r->json('id'), ['status' => 'x'])->assertStatus(422);
        $client->post('/office/portal-clients/'.$r->json('id').'/resend-invite')->assertOk();
    }

    /**
     * Um acesso ao portal por contato, e só de contato que ainda existe: excluir o contato desativa o acesso, e
     * reativar ou reenviar não devolve ao cliente os processos, faturas e documentos dele nem duplica o acesso.
     */
    public function test_acesso_do_portal_nao_volta_para_contato_excluido_nem_duplica_o_cliente(): void
    {
        ['agent' => $client] = $this->escritorio();
        $contact = $client->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente Portal '.self::uid(), 'isClient' => true])->assertStatus(201)->json('id');
        // Primeiro acesso: aceito pelo cliente e depois desativado pelo escritório.
        $oldEmail = 'antigo-'.self::uid().'@teste.local';
        $old = $client->post('/office/portal-clients', ['contactId' => $contact, 'email' => $oldEmail])->assertStatus(201)->json('id');
        AcessoAgent::guest($this)->post('/auth/accept-invite', ['token' => $this->tokenDeConvite($oldEmail, 'portal.invite'), 'name' => 'Cliente', 'password' => 'Senha-Do-Portal-2026!'])->assertOk()->assertJsonPath('redirectTo', '/portal');
        // O aceite já abre a sessão: a lista deixa de mostrar "Nunca acessou".
        $this->assertNotNull(collect($client->get('/office/portal-clients')->json())->firstWhere('id', $old)['lastLoginAt']);
        $client->patch("/office/portal-clients/$old", ['status' => 'INACTIVE'])->assertOk();

        // Novo acesso para o mesmo contato, com outro e-mail: o antigo não volta a valer junto com ele.
        $new = $client->post('/office/portal-clients', ['contactId' => $contact, 'email' => 'novo-'.self::uid().'@teste.local'])->assertStatus(201)->json('id');
        foreach (["/office/portal-clients/$old", "/office/members/$old"] as $path) {
            $client->patch($path, ['status' => 'ACTIVE'])->assertStatus(422)->assertJsonPath('error.code', 'PORTAL_CONTACT_HAS_ACCESS');
        }
        $this->assertSame('INACTIVE', Membership::admin()->find($old)->status);

        // Cancelado o convite novo, o antigo volta; o convite cancelado, então, não é reenviado por cima dele.
        $client->patch("/office/portal-clients/$new", ['status' => 'INACTIVE'])->assertOk();
        $client->patch("/office/portal-clients/$old", ['status' => 'ACTIVE'])->assertOk()->assertJsonPath('status', 'ACTIVE');
        $client->post("/office/portal-clients/$new/resend-invite")->assertStatus(422)->assertJsonPath('error.code', 'PORTAL_CONTACT_HAS_ACCESS');
        $this->assertNull(Membership::admin()->find($new)->inviteTokenHash);
        AcessoAgent::guest($this)->login($oldEmail, 'Senha-Do-Portal-2026!')->assertOk()->assertJsonPath('redirectTo', '/portal');

        // Excluir o contato desativa o acesso; nem a reativação nem o reenvio o devolvem.
        $client->del("/contacts/$contact")->assertStatus(204);
        $this->assertSame('INACTIVE', Membership::admin()->find($old)->status);
        $client->patch("/office/portal-clients/$old", ['status' => 'ACTIVE'])->assertStatus(422)->assertJsonPath('error.code', 'PORTAL_CONTACT_REMOVED');
        $client->post("/office/portal-clients/$new/resend-invite")->assertStatus(422)->assertJsonPath('error.code', 'PORTAL_CONTACT_REMOVED');
        $this->assertSame(['INACTIVE', 'INACTIVE'], [Membership::admin()->find($old)->status, Membership::admin()->find($new)->status]);
        AcessoAgent::guest($this)->login($oldEmail, 'Senha-Do-Portal-2026!')->assertStatus(403)->assertJsonPath('error.code', 'NO_ACTIVE_MEMBERSHIP');
    }

    /**
     * Sem o acesso do portal (aqui, pela exclusão do contato, que desativa o acesso sem passar pela tela de Acesso), a
     * sessão aberta é encerrada. Antes, /auth/me respondia sem escritório e a aba do portal ficava presa no aviso de
     * contexto alterado.
     */
    public function test_sessao_do_portal_sem_acesso_e_encerrada(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $contact = $client->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente Portal '.self::uid(), 'isClient' => true])->assertStatus(201)->json('id');
        $email = 'portal-'.self::uid().'@teste.local';
        $client->post('/office/portal-clients', ['contactId' => $contact, 'email' => $email])->assertStatus(201);
        $first = AcessoAgent::guest($this);
        $first->post('/auth/accept-invite', ['token' => $this->tokenDeConvite($email, 'portal.invite'), 'name' => 'Cliente', 'password' => 'Senha-Do-Portal-2026!'])->assertOk();
        $second = AcessoAgent::guest($this);
        $second->login($email, 'Senha-Do-Portal-2026!')->assertOk()->assertJsonPath('redirectTo', '/portal');
        $identity = json_encode([$second->get('/auth/me')->json('user.id'), $tenant->id, 'PORTAL', null]);
        $second->get('/portal/me', ['X-Orvya-Context' => $identity])->assertOk();
        $sessions = [Crypto::sha256($first->cookies['orvya_sid']), Crypto::sha256($second->cookies['orvya_sid'])];

        $client->del("/contacts/$contact")->assertStatus(204);
        $first->get('/auth/me')->assertStatus(401);
        $second->get('/portal/me', ['X-Orvya-Context' => $identity])->assertStatus(401);
        $this->assertSame(0, Session::admin()->whereIn('id', $sessions)->whereNull('revokedAt')->count());
        // A sessão do aplicativo de quem administra segue normal.
        $client->get('/auth/me')->assertOk()->assertJsonPath('tenant.id', $tenant->id);
    }

    public function test_exclusao_de_vinculo_com_sucessor_e_protecoes(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $owner] = $this->escritorio();
        $lawyer = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER');
        $activity = Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => 'Tarefa', 'responsibleId' => $lawyer['user']->id, 'createdById' => $lawyer['user']->id]);
        TaskList::admin()->create(['tenantId' => $tenant->id, 'ownerId' => $lawyer['user']->id, 'name' => 'Lista', 'isDefault' => true]);
        // O mesmo usuário em outro escritório: nada de lá pode mudar.
        $outro = $this->escritorio();
        Membership::admin()->create(['tenantId' => $outro['tenant']->id, 'userId' => $lawyer['user']->id, 'profile' => 'AUTONOMOUS_LAWYER', 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        $alheia = Activity::admin()->create(['tenantId' => $outro['tenant']->id, 'type' => 'TASK', 'title' => 'Tarefa de outro escritório', 'responsibleId' => $lawyer['user']->id, 'createdById' => $lawyer['user']->id]);
        $members = collect($client->get('/office/members')->json());
        $theirs = $members->firstWhere('userId', $lawyer['user']->id);
        $mine = $members->firstWhere('userId', $owner->id);
        $client->del("/office/members/{$mine['id']}")->assertStatus(422)->assertJsonPath('error.code', 'SELF_DELETE');
        $removed = $client->del("/office/members/{$theirs['id']}");
        $removed->assertOk()->assertJsonPath('removed', true)->assertJsonPath('userId', $lawyer['user']->id)->assertJsonPath('reassignedTo', $owner->id);
        $this->assertSame($owner->id, Activity::admin()->find($activity->id)->responsibleId);
        $this->assertSame(0, Membership::admin()->where('tenantId', $tenant->id)->where('userId', $lawyer['user']->id)->count());
        $this->assertSame(0, Session::admin()->where('userId', $lawyer['user']->id)->where('tenantId', $tenant->id)->whereNull('revokedAt')->count());
        $this->assertFalse(TaskList::admin()->where('tenantId', $tenant->id)->where('ownerId', $owner->id)->where('name', 'Lista')->firstOrFail()->isDefault);
        $lawyer['agent']->get('/contacts')->assertStatus(401);
        $this->assertSame($lawyer['user']->id, Activity::admin()->find($alheia->id)->responsibleId);
        $this->assertSame(1, Membership::admin()->where('tenantId', $outro['tenant']->id)->where('userId', $lawyer['user']->id)->count());
        $client->del('/office/members/'.$outro['agent']->get('/office/members')->json('0.id'))->assertStatus(404);
    }

    public function test_remocao_recusa_ultimo_admin_exige_sucessor_e_aceita_convite_sem_pendencias(): void
    {
        ['tenant' => $tenant, 'user' => $owner] = $this->escritorio();
        $tenantId = $tenant->id;
        $admin = Membership::admin()->where('tenantId', $tenantId)->where('userId', $owner->id)->firstOrFail();
        Tenant::admin()->where('id', $tenantId)->update(['ownerUserId' => null]);
        $remover = static fn (string $id) => Db::adminTx(static fn () => MemberRemoval::removeOfficeMembership($tenantId, $id));
        try {
            $remover($admin->id);
            $this->fail('O último administrador não deveria sair.');
        } catch (AppError $e) {
            $this->assertSame('LAST_ADMIN', $e->errorCode);
        }
        $this->assertSame(1, Membership::admin()->where('id', $admin->id)->count());

        // Sem administrador ativo para receber: quem tem pendências fica; o convite sem pendências sai.
        Membership::admin()->where('id', $admin->id)->update(['status' => 'INACTIVE']);
        $busy = $this->membro($tenantId, 'COLLABORATOR');
        Activity::admin()->create(['tenantId' => $tenantId, 'type' => 'TASK', 'title' => 'Pendência', 'responsibleId' => $busy['user']->id, 'createdById' => $busy['user']->id]);
        $busyId = Membership::admin()->where('tenantId', $tenantId)->where('userId', $busy['user']->id)->value('id');
        try {
            $remover($busyId);
            $this->fail('Quem tem pendências não deveria sair sem sucessor.');
        } catch (AppError $e) {
            $this->assertSame('REASSIGNMENT_REQUIRED', $e->errorCode);
        }
        $invited = User::admin()->create(['email' => 'inv-'.self::uid().'@teste.local', 'name' => 'Convidado', 'passwordHash' => '!invite:'.self::uid()]);
        $invite = Membership::admin()->create(['tenantId' => $tenantId, 'userId' => $invited->id, 'profile' => 'COLLABORATOR', 'status' => 'INVITED']);
        $this->assertSame(['userId' => $invited->id, 'reassignedTo' => null], $remover($invite->id));
        $this->assertSame(0, Membership::admin()->where('id', $invite->id)->count());
    }

    public function test_falha_ao_auditar_desfaz_a_alteracao_do_membro(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $m = $this->membro($tenant->id, 'COORDINATOR');
        $id = Membership::admin()->where('tenantId', $tenant->id)->where('userId', $m['user']->id)->value('id');
        $this->auditoriaIndisponivel();
        $client->patch("/office/members/$id", ['status' => 'INACTIVE'])->assertStatus(500);
        $this->assertSame('ACTIVE', Membership::admin()->find($id)->status);
        $m['agent']->get('/auth/me')->assertOk();
    }

    public function test_titular_e_ultimo_admin_protegidos_na_exclusao(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $owner] = $this->escritorio();
        $co = $this->membro($tenant->id, 'COORDINATOR', ['isAdmin' => true]);
        $ownerMembership = collect($client->get('/office/members')->json())->firstWhere('userId', $owner->id);
        $co['agent']->del("/office/members/{$ownerMembership['id']}")->assertStatus(422)->assertJsonPath('error.code', 'OWNER_PROTECTED');
        Tenant::admin()->where('id', $tenant->id)->update(['ownerUserId' => null]);
        // Último administrador ativo além do próprio: o coordenador só pode excluir enquanto houver outro admin.
        $coMembership = collect($client->get('/office/members')->json())->firstWhere('userId', $co['user']->id);
        Membership::admin()->where('id', $coMembership['id'])->update(['isAdmin' => false]);
        Membership::admin()->where('tenantId', $tenant->id)->where('userId', $owner->id)->update(['isAdmin' => true]);
        $other = $this->membro($tenant->id, 'COORDINATOR', ['isAdmin' => true]);
        $other['agent']->del("/office/members/{$ownerMembership['id']}")->assertOk();
        $this->assertSame(0, Membership::admin()->where('id', $ownerMembership['id'])->count());
    }

    public function test_equipes_crud_com_validacao_e_isolamento(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $m = $this->membro($tenant->id, 'SUPERVISED_LAWYER');
        $c = $client->post('/office/teams', ['name' => 'Equipe Trabalhista', 'memberIds' => [$user->id, $m['user']->id]]);
        $c->assertStatus(201)->assertJsonCount(2, 'members');
        $id = $c->json('id');
        $client->post('/office/teams', ['name' => '', 'memberIds' => []])->assertStatus(422);
        $client->post('/office/teams', ['name' => 'equipe trabalhista', 'memberIds' => [$user->id]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'name');
        $other = $this->escritorio();
        $client->post('/office/teams', ['name' => 'Intrusa', 'memberIds' => [$other['user']->id]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'memberIds');
        $u = $client->put("/office/teams/$id", ['name' => 'Equipe Cível', 'memberIds' => [$m['user']->id]]);
        $u->assertOk()->assertJsonPath('name', 'Equipe Cível');
        $this->assertSame([$m['user']->id], array_column($u->json('members'), 'userId'));
        $client->get("/office/teams/$id")->assertOk();
        $other['agent']->get("/office/teams/$id")->assertStatus(404);
        $other['agent']->del("/office/teams/$id")->assertStatus(404);
        $m['agent']->get('/office/teams')->assertStatus(403);
        $client->del("/office/teams/$id")->assertStatus(204);
        $client->get('/office/teams')->assertOk()->assertExactJson([]);
        $this->assertSame(0, Team::admin()->where('tenantId', $tenant->id)->count());
    }

    public function test_equipe_com_membro_desativado_segue_editavel(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $saiu = $this->membro($tenant->id, 'SUPERVISED_LAWYER');
        $novo = $this->membro($tenant->id, 'COLLABORATOR');
        $team = $client->post('/office/teams', ['name' => 'Equipe '.self::uid(), 'memberIds' => [$user->id, $saiu['user']->id]])->assertStatus(201)->json('id');
        $saiuId = Membership::admin()->where('tenantId', $tenant->id)->where('userId', $saiu['user']->id)->value('id');
        $client->patch("/office/members/$saiuId", ['status' => 'INACTIVE'])->assertOk();
        // A desativação não tira a pessoa da equipe, e a tela devolve os envolvidos como estão: renomear continua possível.
        $nome = 'Equipe renomeada '.self::uid();
        $u = $client->put("/office/teams/$team", ['name' => $nome, 'memberIds' => [$user->id, $saiu['user']->id]]);
        $u->assertOk()->assertJsonPath('name', $nome);
        $this->assertEqualsCanonicalizing([$user->id, $saiu['user']->id], array_column($u->json('members'), 'userId'));
        // Quem entra precisa estar ativo ou convidado: o desativado não entra em outra equipe.
        $client->post('/office/teams', ['name' => 'Outra '.self::uid(), 'memberIds' => [$saiu['user']->id]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'memberIds');
        $client->put("/office/teams/$team", ['name' => $nome, 'memberIds' => [$user->id, $novo['user']->id]])->assertOk();
        // Retirado, ele não volta pela edição enquanto estiver desativado; usuário de outro escritório segue recusado.
        $client->put("/office/teams/$team", ['name' => $nome, 'memberIds' => [$user->id, $saiu['user']->id]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'memberIds');
        $other = $this->escritorio();
        $client->put("/office/teams/$team", ['name' => $nome, 'memberIds' => [$user->id, $other['user']->id]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'memberIds');
        $this->assertEqualsCanonicalizing([$user->id, $novo['user']->id], array_column($client->get("/office/teams/$team")->json('members'), 'userId'));
    }

    public function test_equipe_com_atividade_em_aberto_nao_e_excluida(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $team = $client->post('/office/teams', ['name' => 'Equipe '.self::uid(), 'memberIds' => [$user->id]])->json('id');
        Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => 'Em aberto', 'responsibleTeamId' => $team, 'createdById' => $user->id]);
        $r = $client->del("/office/teams/$team");
        $r->assertStatus(422)->assertJsonPath('error.code', 'TEAM_HAS_OPEN_ACTIVITIES');
        $this->assertStringContainsString('1 atividade em aberto', $r->json('error.message'));
        Activity::admin()->where('responsibleTeamId', $team)->update(['status' => 'DONE']);
        $client->del("/office/teams/$team")->assertStatus(204);
        $this->assertNull(Activity::admin()->where('tenantId', $tenant->id)->where('title', 'Em aberto')->value('responsibleTeamId'));
    }

    public function test_limpezas_exigem_confirmacao_e_sao_auditadas(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $office = $client->get('/office')->json();
        $contact = $client->post('/contacts', ['kind' => 'PERSON', 'name' => 'Contato a remover']);
        $client->post('/office/maintenance/cleanup-financial', ['confirm' => $office['name']])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Digite LIMPAR para confirmar.');
        $account = FinancialAccount::admin()->where('tenantId', $tenant->id)->firstOrFail();
        $category = FinancialCategory::admin()->where('tenantId', $tenant->id)->where('name', 'Aluguel')->firstOrFail();
        FinancialEntry::admin()->create(['tenantId' => $tenant->id, 'direction' => 'EXPENSE', 'kind' => 'OTHER', 'dueDate' => Carbon::now(), 'description' => 'Conta', 'value' => '10.00', 'categoryId' => $category->id, 'accountId' => $account->id, 'createdById' => $user->id]);
        $ok = $client->post('/office/maintenance/cleanup-financial', ['confirm' => 'limpar']);
        $ok->assertOk()->assertJson(['entries' => 1, 'transfers' => 0, 'bills' => 0]);
        $this->assertSame(0, FinancialEntry::admin()->where('tenantId', $tenant->id)->count());
        $client->post('/office/maintenance/cleanup-account', ['confirm' => 'errado'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'O texto digitado não confere com o nome do escritório.');
        $acc = $client->post('/office/maintenance/cleanup-account', ['confirm' => ' '.mb_strtoupper($office['name']).' ']);
        $acc->assertOk()->assertJsonPath('contacts', 1);
        $this->assertSame(0, $client->get('/contacts')->json('total'));
        $this->assertSame(2, AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'like', 'office.maintenance%')->count());
        $this->assertNull(Contact::admin()->find($contact->json('id')));
    }

    public function test_limpeza_de_conta_devolve_a_cota_e_remove_arquivos(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $storage = app(StorageService::class);
        $key = $storage->key($tenant->id, 'documents', 'contrato.pdf');
        $storage->put($key, 'pdf', 'application/pdf');
        Document::admin()->create(['tenantId' => $tenant->id, 'kind' => 'FILE', 'description' => 'Contrato', 'storageKey' => $key, 'sizeBytes' => 3, 'responsibleId' => $user->id, 'createdById' => $user->id]);
        Tenant::admin()->where('id', $tenant->id)->update(['storageUsedBytes' => 3]);
        $name = $client->get('/office')->json('name');
        $client->post('/office/maintenance/cleanup-account', ['confirm' => $name])->assertOk();
        $this->assertSame('0', Tenant::admin()->find($tenant->id)->storageUsedBytes);
        $this->assertNull($storage->size($key));
    }

    public function test_limpeza_de_conta_remove_os_arquivos_de_todas_as_origens_uma_vez_cada(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $base = ['tenantId' => $tenant->id];
        $autor = ['responsibleId' => $user->id, 'createdById' => $user->id];
        $k = static fn (string $nome) => "tenants/{$tenant->id}/documents/$nome";
        $doc = Document::admin()->create($base + $autor + ['kind' => 'FILE', 'description' => 'Peça', 'storageKey' => $k('doc'), 'sizeBytes' => 1]);
        // Via assinada da assinatura digital descontinuada: o arquivo é o mesmo do arquivo de evidências e fica para o expurgo.
        $signedCopy = "tenants/{$tenant->id}/signatures/signed.pdf";
        $viaAssinada = Document::admin()->create($base + $autor + ['kind' => 'FILE', 'description' => 'Via final', 'storageKey' => $signedCopy, 'sizeBytes' => 1]);
        $activity = Activity::admin()->create($base + $autor + ['type' => 'TASK', 'title' => 'Tarefa']);
        ActivityAttachment::admin()->create($base + ['activityId' => $activity->id, 'fileName' => 'a.pdf', 'storageKey' => $k('activity'), 'mimeType' => 'application/pdf', 'sizeBytes' => 1, 'createdById' => $user->id]);
        $contact = Contact::admin()->create($base + ['kind' => 'PERSON', 'name' => 'Cliente', 'photoKey' => $k('contact-photo'), 'createdById' => $user->id]);
        Expense::admin()->create($base + ['kind' => 'CLIENT_EXPENSE', 'date' => '2026-10-10', 'value' => '10.00', 'description' => 'Custas', 'attachmentKeys' => [$k('expense-1'), $k('expense-2')], 'clientId' => $contact->id, 'responsibleId' => $user->id]);
        $account = FinancialAccount::admin()->where('tenantId', $tenant->id)->firstOrFail();
        $category = FinancialCategory::admin()->where('tenantId', $tenant->id)->where('name', 'Aluguel')->firstOrFail();
        FinancialEntry::admin()->create($base + ['direction' => 'EXPENSE', 'kind' => 'OTHER', 'dueDate' => Carbon::now(), 'description' => 'Conta', 'value' => '10.00', 'categoryId' => $category->id, 'accountId' => $account->id, 'createdById' => $user->id, 'attachmentKeys' => [$k('entry')]]);
        DocumentTemplate::admin()->create($base + ['title' => 'Modelo', 'sizeBytes' => 700]);
        Tenant::admin()->where('id', $tenant->id)->update(['storageUsedBytes' => 5000]);
        $removed = [];
        $this->mock(StorageService::class, static function ($storage) use (&$removed) {
            $storage->shouldReceive('remove')->andReturnUsing(static function (string $key) use (&$removed) {
                $removed[] = $key;
            });
        });
        $client->post('/office/maintenance/cleanup-account', ['confirm' => $tenant->name])->assertOk();
        $this->assertEqualsCanonicalizing(array_map($k, ['activity', 'contact-photo', 'doc', 'entry', 'expense-1', 'expense-2']), $removed);
        $this->assertNotContains($signedCopy, $removed);
        $this->assertNull(Document::admin()->find($viaAssinada->id));
        // Dos arquivos que contam na cota, só os modelos de documento sobrevivem.
        $this->assertSame('700', Tenant::admin()->find($tenant->id)->storageUsedBytes);
    }

    public function test_falha_de_auditoria_na_limpeza_nao_apaga_registros_nem_arquivos(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $storage = app(StorageService::class);
        $key = $storage->key($tenant->id, 'documents', 'contrato.pdf');
        $storage->put($key, 'pdf', 'application/pdf');
        $doc = Document::admin()->create(['tenantId' => $tenant->id, 'kind' => 'FILE', 'description' => 'Contrato', 'storageKey' => $key, 'sizeBytes' => 3, 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $this->auditoriaIndisponivel();
        $client->post('/office/maintenance/cleanup-account', ['confirm' => $tenant->name])->assertStatus(500);
        $this->assertNotNull(Document::admin()->find($doc->id));
        $this->assertSame(3, $storage->size($key));
    }

    /** A limpeza desativa os acessos do portal (os contatos saem): as sessões abertas no portal também, sem esperar o vencimento. */
    public function test_limpeza_de_conta_encerra_as_sessoes_do_portal(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $contact = $client->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente Portal '.self::uid(), 'isClient' => true])->assertStatus(201)->json('id');
        $email = 'portal-'.self::uid().'@teste.local';
        $client->post('/office/portal-clients', ['contactId' => $contact, 'email' => $email])->assertStatus(201);
        $portal = AcessoAgent::guest($this);
        $portal->post('/auth/accept-invite', ['token' => $this->tokenDeConvite($email, 'portal.invite'), 'name' => 'Cliente', 'password' => 'Senha-Do-Portal-2026!'])->assertOk();
        $portal->get('/portal/me')->assertOk();
        $client->post('/office/maintenance/cleanup-account', ['confirm' => $tenant->name])->assertOk();
        $portal->get('/auth/me')->assertStatus(401);
        $this->assertSame(0, Session::admin()->where('tenantId', $tenant->id)->where('kind', 'PORTAL')->whereNull('revokedAt')->count());
        $client->get('/auth/me')->assertOk();
    }

    public function test_limpeza_do_financeiro_leva_os_anexos_e_devolve_a_cota(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $storage = app(StorageService::class);
        $key = $storage->key($tenant->id, 'financial', 'recibo.pdf');
        $storage->put($key, 'pdf', 'application/pdf');
        $account = FinancialAccount::admin()->where('tenantId', $tenant->id)->firstOrFail();
        $category = FinancialCategory::admin()->where('tenantId', $tenant->id)->where('name', 'Aluguel')->firstOrFail();
        FinancialEntry::admin()->create(['tenantId' => $tenant->id, 'direction' => 'EXPENSE', 'kind' => 'OTHER', 'dueDate' => Carbon::now(), 'description' => 'Conta', 'value' => '10.00', 'categoryId' => $category->id, 'accountId' => $account->id, 'createdById' => $user->id, 'attachmentKeys' => [$key]]);
        Tenant::admin()->where('id', $tenant->id)->update(['storageUsedBytes' => 10]);
        $client->post('/office/maintenance/cleanup-financial', ['confirm' => 'LIMPAR'])->assertOk()->assertJson(['entries' => 1]);
        $this->assertNull($storage->size($key));
        $this->assertSame('7', Tenant::admin()->find($tenant->id)->storageUsedBytes);
    }

    public function test_sessoes_ativas_e_encerrar_todas(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $m = $this->membro($tenant->id, 'COLLABORATOR');
        $s = $client->get('/office/security/sessions')->assertOk()->json();
        $this->assertGreaterThanOrEqual(2, count($s));
        $this->assertTrue(collect($s)->contains('current', true));
        $this->assertSame(16, strlen($s[0]['id']));
        $this->assertArrayHasKey('userName', $s[0]);
        $r = $client->post('/office/security/logout-all')->assertOk();
        $this->assertGreaterThanOrEqual(1, $r->json('revoked'));
        $m['agent']->get('/auth/me')->assertStatus(401);
        $client->get('/auth/me')->assertOk();
    }

    public function test_encerrar_todas_revoga_somente_o_snapshot_e_preserva_a_sessao_excluida(): void
    {
        ['agent' => $subject, 'tenant' => $tenant] = $this->escritorio();
        $outside = $this->escritorio();
        $operator = $this->membro($tenant->id, 'COORDINATOR', ['isAdmin' => true]);
        // Sem sessão no snapshot: quem entra durante a revogação não pertence ao conjunto de usuários travado pelo lote.
        $late = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER');
        Session::admin()->where('userId', $late['user']->id)->delete();
        $token = Crypto::token(32);
        $keptId = Crypto::sha256($token);
        $armed = true;
        Event::listen(QueryExecuted::class, static function (QueryExecuted $e) use (&$armed, $tenant, $late, $keptId) {
            if ($armed && $e->connectionName === 'admin' && str_contains($e->sql, 'select "id", "userId" from "Session"') && in_array($tenant->id, $e->bindings, true)) {
                $armed = false;
                Database::connection('owner')->table('Session')->insert([
                    'id' => $keptId, 'kind' => 'APP', 'userId' => $late['user']->id, 'tenantId' => $tenant->id,
                    'expiresAt' => Carbon::now()->addHour(), 'absoluteExpiresAt' => Carbon::now()->addDay(),
                ]);
            }
        });
        $operator['agent']->post('/office/security/logout-all')->assertOk()->assertJsonPath('revoked', 1);
        $this->assertFalse($armed);
        $late['agent']->cookies['orvya_sid'] = $token;
        $subject->get('/auth/me')->assertStatus(401);
        $operator['agent']->get('/auth/me')->assertOk();
        $outside['agent']->get('/auth/me')->assertOk();
        $late['agent']->get('/auth/me')->assertOk();

        $extra = AcessoAgent::guest($this);
        $extra->login($late['email'])->assertOk();
        app(SessionService::class)->revokeAllForUser($late['user']->id, $keptId);
        $late['agent']->get('/auth/me')->assertOk();
        $extra->get('/auth/me')->assertStatus(401);
    }

    /**
     * A sessão é da pessoa: a de um membro parada em outro escritório voltaria para cá pela troca de escritório, sem
     * novo login. "Encerrar todas" também a encerra; quem não tem vínculo ativo aqui não é afetado.
     */
    public function test_encerrar_todas_alcanca_o_membro_parado_em_outro_escritorio(): void
    {
        ['agent' => $admin, 'tenant' => $tenant] = $this->escritorio();
        $outro = $this->escritorio();
        $multi = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER');
        Membership::admin()->create(['tenantId' => $outro['tenant']->id, 'userId' => $multi['user']->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        $multi['agent']->post('/auth/switch-tenant', ['tenantId' => $outro['tenant']->id])->assertStatus(204);
        // Desativado aqui e ativo no outro escritório: não volta para cá pela troca e segue conectado lá.
        $exMembro = $this->membro($outro['tenant']->id, 'COLLABORATOR');
        Membership::admin()->create(['tenantId' => $tenant->id, 'userId' => $exMembro['user']->id, 'profile' => 'COLLABORATOR', 'status' => 'INACTIVE', 'acceptedAt' => Carbon::now()]);
        $this->assertCount(1, $admin->get('/office/security/sessions')->json());

        $admin->post('/office/security/logout-all')->assertOk()->assertJsonPath('revoked', 1);
        $multi['agent']->get('/auth/me')->assertStatus(401);
        $multi['agent']->post('/auth/switch-tenant', ['tenantId' => $tenant->id])->assertStatus(401);
        $exMembro['agent']->get('/auth/me')->assertOk()->assertJsonPath('tenant.id', $outro['tenant']->id);
        $outro['agent']->get('/auth/me')->assertOk();
        $admin->get('/auth/me')->assertOk();
        // A pessoa entra de novo normalmente.
        AcessoAgent::guest($this)->login($multi['email'])->assertOk();
    }

    public function test_escritorio_somente_leitura_ainda_permite_encerrar_sessoes(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        Tenant::admin()->where('id', $tenant->id)->update(['status' => 'SUSPENDED']);
        $client->post('/office/members', self::convite('x-'.self::uid().'@teste.local', 'Nome'))->assertStatus(403)->assertJsonPath('error.code', 'TENANT_READ_ONLY');
        $client->post('/office/security/logout-all')->assertOk();
    }

    public function test_convite_grava_auditoria_antes_do_email(): void
    {
        ['agent' => $client] = $this->escritorio();
        $email = 'audit-'.self::uid().'@teste.local';
        $r = $client->post('/office/members', self::convite($email, 'Nome Digitado'))->assertStatus(201);
        $membershipId = $r->json('id');
        $invite = OutboundMessage::admin()->where('to', $email)->firstOrFail();
        $log = AuditLog::admin()->where('entityId', $membershipId)->where('action', 'membership.invite')->firstOrFail();
        $this->assertTrue($log->createdAt->lte($invite->createdAt));
    }
}
