<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\User;
use App\Modules\Auth\AuthService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Acesso desativado do portal não prende o e-mail: o cliente volta por outro contato, ou entra como usuário. */
class Lote07EquipeConviteTest extends TestCase
{
    use AcessoFixtures;

    private const SENHA = 'Senha-Do-Portal-2026!';

    private function contato(AcessoAgent $c): string
    {
        return $c->post('/contacts', ['kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true])->assertStatus(201)->json('id');
    }

    private function aceita(string $email, string $template): void
    {
        AcessoAgent::guest($this)->post('/auth/accept-invite', ['token' => $this->tokenDeConvite($email, $template), 'name' => 'Pessoa', 'password' => self::SENHA])->assertOk();
    }

    public function test_convite_no_contato_errado_pode_ser_refeito_no_certo(): void
    {
        ['agent' => $c, 'tenant' => $t] = $this->escritorio();
        $email = 'cli-'.self::uid().'@teste.local';
        [$errado, $certo] = [$this->contato($c), $this->contato($c)];
        $p = $c->post('/office/portal-clients', ['contactId' => $errado, 'email' => $email])->assertStatus(201)->json('id');
        // Convite pendente ou acesso ativo: continua recusado.
        $c->post('/office/portal-clients', ['contactId' => $certo, 'email' => $email])->assertStatus(422);
        $this->aceita($email, 'portal.invite');
        $c->post('/office/portal-clients', ['contactId' => $certo, 'email' => $email])->assertStatus(422);
        $c->patch("/office/portal-clients/$p", ['status' => 'INACTIVE'])->assertOk();

        $r = $c->post('/office/portal-clients', ['contactId' => $certo, 'email' => $email]);
        $r->assertStatus(201)->assertJsonPath('id', $p)->assertJsonPath('status', 'INVITED')->assertJsonPath('contactId', $certo);
        $m = Membership::admin()->find($p);
        $this->assertNull($m->acceptedAt);
        $this->assertSame(1, Membership::admin()->where('tenantId', $t->id)->where('isCustomerPortal', true)->count());
        $this->assertSame($errado, AuditLog::admin()->where('entityId', $p)->where('action', 'portal.invite')->orderByDesc('createdAt')->first()->before['contactId']);
        // Só o convite novo abre o portal, e no contato certo.
        AcessoAgent::guest($this)->login($email, self::SENHA)->assertStatus(403);
        $this->aceita($email, 'portal.invite');
        $this->assertSame(['ACTIVE', $certo], [Membership::admin()->find($p)->status, Membership::admin()->find($p)->contactId]);
    }

    public function test_contato_excluido_ou_perdido_na_limpeza_libera_o_email_para_outro_contato(): void
    {
        ['agent' => $c] = $this->escritorio();
        foreach (['excluído', 'limpeza'] as $caso) {
            $email = 'cli-'.self::uid().'@teste.local';
            $velho = $this->contato($c);
            $p = $c->post('/office/portal-clients', ['contactId' => $velho, 'email' => $email])->assertStatus(201)->json('id');
            $caso === 'excluído' ? $c->del("/contacts/$velho")->assertStatus(204) : Membership::admin()->where('id', $p)->update(['status' => 'INACTIVE', 'contactId' => null]);
            $c->post('/office/portal-clients', ['contactId' => $this->contato($c), 'email' => $email])->assertStatus(201)->assertJsonPath('status', 'INVITED');
        }
    }

    public function test_cliente_com_portal_desativado_pode_virar_usuario_do_escritorio(): void
    {
        ['agent' => $c, 'tenant' => $t] = $this->escritorio();
        $email = 'cli-'.self::uid().'@teste.local';
        $p = $c->post('/office/portal-clients', ['contactId' => $this->contato($c), 'email' => $email])->assertStatus(201)->json('id');
        $convite = ['name' => 'Estagiária', 'email' => $email, 'profile' => 'SUPERVISED_LAWYER', 'canAccessFinancial' => true];
        $c->post('/office/members', $convite)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Este e-mail já está cadastrado como cliente do portal. Desative o acesso dele em Clientes antes de convidar.');
        $this->aceita($email, 'portal.invite');
        $c->patch("/office/portal-clients/$p", ['status' => 'INACTIVE'])->assertOk();
        $c->post('/office/members', $convite)->assertStatus(201)->assertJsonPath('id', $p)->assertJsonPath('isCustomerPortal', false)->assertJsonPath('contactId', null)->assertJsonPath('profile', 'SUPERVISED_LAWYER')->assertJsonPath('name', 'Estagiária');
        $this->assertSame([], $c->get('/office/portal-clients')->json());
        $this->aceita($email, 'membership.invite');
        $this->assertSame(['ACTIVE', false], [Membership::admin()->find($p)->status, Membership::admin()->find($p)->isCustomerPortal]);
    }

    public function test_usuario_do_escritorio_desativado_nao_vira_cliente_do_portal(): void
    {
        ['agent' => $c, 'tenant' => $t] = $this->escritorio();
        $email = 'ex-'.self::uid().'@teste.local';
        $u = User::admin()->create(['email' => $email, 'name' => 'Ex', 'passwordHash' => AuthService::hashPassword(self::PASSWORD), 'passwordChangedAt' => Carbon::now()]);
        Membership::admin()->create(['tenantId' => $t->id, 'userId' => $u->id, 'profile' => 'COLLABORATOR', 'status' => 'INACTIVE', 'acceptedAt' => Carbon::now()]);
        $c->post('/office/portal-clients', ['contactId' => $this->contato($c), 'email' => $email])->assertStatus(422);
    }
}
