<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Email\Suppressions;
use Tests\TestCase;

/** Convite a endereço que não recebe e-mails: quem convida fica sabendo, em vez de ler "Convite enviado". */
class ConviteBloqueadoTest extends TestCase
{
    use AcessoFixtures;

    private const MESSAGE = 'Este e-mail não recebe mensagens do Orvya: os envios anteriores voltaram ou o endereço foi bloqueado. Confira o endereço com a pessoa.';

    private static function bloqueado(): string
    {
        $email = 'bloqueado-'.self::uid().'@teste.local';
        Suppressions::recordBounce($email, '5.1.1', 'caixa inexistente');

        return $email;
    }

    private const PERFIL = ['profile' => 'AUTONOMOUS_LAWYER', 'isAdmin' => false, 'canAccessFinancial' => false, 'canAccessHonoraries' => false];

    public function test_convite_da_equipe_e_do_portal_recusa_o_endereco_bloqueado_sem_criar_nada(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $contato = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Cliente', 'createdById' => $user->id]);
        foreach (['/office/members' => self::PERFIL + ['name' => 'Ana'], '/office/portal-clients' => ['contactId' => $contato->id]] as $rota => $corpo) {
            $email = self::bloqueado();
            $client->post($rota, $corpo + ['email' => $email])->assertStatus(422)
                ->assertJsonPath('error.details.fieldErrors.0', ['path' => 'email', 'message' => self::MESSAGE]);
            $this->assertFalse(User::admin()->where('email', $email)->exists(), $rota);
            $this->assertFalse(OutboundMessage::admin()->where('to', $email)->exists(), $rota);
        }
        $this->assertSame(1, Membership::admin()->where('tenantId', $tenant->id)->count());
    }

    public function test_reenvio_a_endereco_bloqueado_avisa_e_conserva_o_convite_que_ja_existe(): void
    {
        ['agent' => $client, 'tenant' => $tenant] = $this->escritorio();
        $sa = $this->superAdmin();
        $email = 'convidado-'.self::uid().'@teste.local';
        $id = $client->post('/office/members', self::PERFIL + ['name' => 'Ana', 'email' => $email])->assertStatus(201)->json('id');
        $token = Membership::admin()->findOrFail($id)->inviteTokenHash;
        Suppressions::recordBounce($email, '5.1.1', 'caixa inexistente');
        foreach ([[$client, "/office/members/$id/resend-invite"], [$sa['agent'], "/superadmin/tenants/{$tenant->id}/members/$id/resend-invite"]] as [$agent, $rota]) {
            $agent->post($rota)->assertStatus(422)->assertJsonPath('error.code', 'EMAIL_SUPPRESSED')->assertJsonPath('error.message', self::MESSAGE);
        }
        $this->assertSame($token, Membership::admin()->findOrFail($id)->inviteTokenHash);
        $this->assertSame(1, OutboundMessage::admin()->where('to', $email)->count());
        // Desbloqueado, o reenvio volta a funcionar.
        Suppressions::release($email);
        $client->post("/office/members/$id/resend-invite")->assertOk();
    }

    public function test_convites_do_super_admin_recusam_o_endereco_bloqueado(): void
    {
        ['tenant' => $tenant] = $this->escritorio();
        $sa = $this->superAdmin()['agent'];
        $nome = 'Escritório novo '.self::uid();
        foreach ([
            ["/superadmin/tenants/{$tenant->id}/members", static fn (string $e) => self::PERFIL + ['name' => 'Ana', 'email' => $e], null],
            ['/superadmin/admins', static fn (string $e) => ['name' => 'Ana', 'email' => $e, 'role' => 'SUPPORT', 'platformAreas' => ['CLIENTS']], null],
            ['/superadmin/tenants', static fn (string $e) => ['name' => $nome, 'planCode' => 'PROFISSIONAL', 'cycle' => 'MONTHLY', 'owner' => ['mode' => 'INVITE', 'name' => 'Ana', 'email' => $e], 'initialState' => ['mode' => 'TRIAL']], 'owner.email'],
        ] as [$rota, $corpo, $campo]) {
            $email = self::bloqueado();
            $r = $sa->post($rota, $corpo($email))->assertStatus(422);
            // Só o cadastro do escritório mostra o erro no campo; as outras duas telas mostram a mensagem no aviso.
            $campo === null ? $r->assertJsonPath('error.message', self::MESSAGE) : $r->assertJsonPath('error.details.fieldErrors.0', ['path' => $campo, 'message' => self::MESSAGE]);
            $this->assertFalse(User::admin()->where('email', $email)->exists(), $rota);
        }
        $this->assertFalse(Tenant::admin()->where('name', $nome)->exists());
    }

    public function test_link_de_senha_do_super_admin_avisa_quando_a_caixa_nao_existe(): void
    {
        ['user' => $user, 'email' => $email] = $this->escritorio();
        $sa = $this->superAdmin()['agent'];
        Suppressions::recordBounce($email, '5.1.1', 'caixa inexistente');
        $sa->post("/superadmin/users/{$user->id}/password-reset", ['delivery' => 'EMAIL'])->assertStatus(422)->assertJsonPath('error.message', self::MESSAGE);
        $this->assertFalse(OutboundMessage::admin()->where('to', $email)->where('template', 'password.reset')->exists());
        // O link para copiar não depende do e-mail.
        $sa->post("/superadmin/users/{$user->id}/password-reset", ['delivery' => 'LINK'])->assertOk();
    }
}
