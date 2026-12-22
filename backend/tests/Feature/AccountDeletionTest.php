<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\Session;
use App\Models\User;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Exclusão da própria conta (Meu perfil e app do iPhone, App Review 5.1.1(v)). */
class AccountDeletionTest extends TestCase
{
    public function test_membro_exclui_a_propria_conta_com_a_senha_e_perde_a_sessao(): void
    {
        ['client' => $owner, 'tenant' => $tenant, 'user' => $ownerUser] = $this->createTenantWithOwner();
        ['client' => $member, 'user' => $user] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');

        $member->get('/me/account-deletion')->assertOk()->assertJson(['mode' => 'IMMEDIATE', 'reasons' => [], 'ownedOffices' => [], 'requiresPassword' => true]);
        $member->post('/me/account-deletion', ['password' => 'errada'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'password');
        $this->assertNotNull(User::admin()->find($user->id));

        $member->post('/me/account-deletion', ['password' => self::PASSWORD, 'reason' => 'Não uso mais'])->assertOk()->assertJson(['status' => 'DELETED']);

        $this->assertNull(User::admin()->find($user->id));
        $this->assertSame(0, Membership::admin()->where('userId', $user->id)->count());
        $this->assertSame(0, Session::admin()->where('userId', $user->id)->count());
        $member->get('/auth/me')->assertStatus(401);
        $this->assertSame(1, OutboundMessage::admin()->where('to', $user->email)->where('template', 'account.deleted')->count());
        $this->assertTrue(AuditLog::admin()->where('action', 'user.self_delete')->where('entityId', $user->id)->exists());
        // O escritório e o titular seguem intactos.
        $owner->get('/auth/me')->assertOk();
        $this->assertNotNull(User::admin()->find($ownerUser->id));
    }

    public function test_responsabilidades_passam_a_um_administrador(): void
    {
        ['tenant' => $tenant, 'user' => $ownerUser] = $this->createTenantWithOwner();
        ['client' => $member, 'user' => $user] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'title' => 'Processo '.self::uid(), 'type' => 'CASE', 'status' => 'ACTIVE', 'visibility' => 'PUBLIC', 'createdById' => $user->id, 'responsibleId' => $user->id]);

        $member->post('/me/account-deletion', ['password' => self::PASSWORD])->assertOk();

        $this->assertSame($ownerUser->id, Matter::admin()->find($matter->id)->responsibleId);
    }

    public function test_titular_do_escritorio_gera_pedido_ao_suporte_sem_excluir_nada(): void
    {
        ['client' => $owner, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();

        $owner->get('/me/account-deletion')->assertOk()->assertJson(['mode' => 'REQUEST', 'ownedOffices' => [['id' => $tenant->id, 'name' => $tenant->name]]]);
        $owner->post('/me/account-deletion', ['password' => self::PASSWORD])->assertOk()->assertJson(['status' => 'REQUESTED']);

        $this->assertNotNull(User::admin()->find($user->id));
        $toSupport = OutboundMessage::admin()->where('to', 'suporte@orvya.net')->where('template', 'account.deletion.requested')->orderByDesc('createdAt')->get()
            ->filter(static fn ($m) => str_contains((string) ($m->payload['html'] ?? ''), $user->id));
        $this->assertCount(1, $toSupport);
        $this->assertSame(1, OutboundMessage::admin()->where('to', $user->email)->where('template', 'account.deletion.requested')->count());
        $this->assertTrue(AuditLog::admin()->where('action', 'user.self_delete.requested')->where('entityId', $user->id)->exists());
        $owner->get('/auth/me')->assertOk();
    }

    public function test_unico_administrador_de_outro_escritorio_precisa_definir_outro_antes(): void
    {
        ['tenant' => $tenant, 'user' => $ownerUser] = $this->createTenantWithOwner();
        ['client' => $member, 'user' => $user] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER', ['isAdmin' => true]);
        Membership::admin()->where('tenantId', $tenant->id)->where('userId', $ownerUser->id)->update(['isAdmin' => false]);

        $member->get('/me/account-deletion')->assertOk()->assertJsonPath('mode', 'BLOCKED')->assertJsonPath('reasons.0.code', 'LAST_ADMIN');
        $member->post('/me/account-deletion', ['password' => self::PASSWORD])->assertStatus(422)->assertJsonPath('error.code', 'LAST_ADMIN');
        $this->assertNotNull(User::admin()->find($user->id));
    }

    public function test_conta_da_plataforma_nao_se_exclui_pelo_perfil(): void
    {
        ['client' => $admin, 'user' => $user] = $this->createSuperAdmin();

        $admin->get('/me/account-deletion')->assertOk()->assertJsonPath('mode', 'BLOCKED')->assertJsonPath('reasons.0.code', 'PLATFORM_ACCOUNT');
        $admin->post('/me/account-deletion', ['password' => self::PASSWORD])->assertStatus(422)->assertJsonPath('error.code', 'PLATFORM_ACCOUNT');
        $this->assertNotNull(User::admin()->find($user->id));
    }

    public static function acessoPorProvedor(): array
    {
        return ['Google' => ['googleSub'], 'Apple' => ['appleSub']];
    }

    /** Cadastro só com Google ou só com a Apple: a senha é aleatória e a pessoa não a conhece, então confirma com o e-mail. */
    #[DataProvider('acessoPorProvedor')]
    public function test_conta_sem_senha_propria_confirma_com_o_email(string $provider): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $member, 'user' => $user] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        User::admin()->where('id', $user->id)->update([$provider => 'sub-'.self::uid(), 'passwordChangedAt' => null]);

        $member->get('/me/account-deletion')->assertOk()->assertJson(['mode' => 'IMMEDIATE', 'requiresPassword' => false]);
        foreach ([[], ['password' => self::PASSWORD], ['confirmEmail' => 'outra-'.$user->email]] as $body) {
            $member->post('/me/account-deletion', $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'confirmEmail');
        }
        $this->assertNotNull(User::admin()->find($user->id));

        $member->post('/me/account-deletion', ['confirmEmail' => $user->email])->assertOk()->assertJson(['status' => 'DELETED']);
        $this->assertNull(User::admin()->find($user->id));
        $member->get('/auth/me')->assertStatus(401);
    }

    /** Ligar o Google ou a Apple não dispensa a senha de quem tem uma. */
    #[DataProvider('acessoPorProvedor')]
    public function test_conta_com_senha_propria_confirma_com_a_senha_mesmo_com_provedor_ligado(string $provider): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $member, 'user' => $user] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        User::admin()->where('id', $user->id)->update([$provider => 'sub-'.self::uid()]);

        $member->get('/me/account-deletion')->assertOk()->assertJsonPath('requiresPassword', true);
        $member->post('/me/account-deletion', ['confirmEmail' => $user->email])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'password');
        $this->assertNotNull(User::admin()->find($user->id));

        $member->post('/me/account-deletion', ['password' => self::PASSWORD])->assertOk()->assertJson(['status' => 'DELETED']);
    }

    public function test_exige_csrf_e_sessao(): void
    {
        $this->postJson('/api/v1/me/account-deletion', ['password' => 'x'])->assertStatus(403);
        $this->getJson('/api/v1/me/account-deletion')->assertStatus(401);
    }
}
