<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Tenant;
use Tests\TestCase;

/** Ficha do escritório no Super Admin: cadastro, capacidade e resumo da cobrança. */
class SuperadminFichaTest extends TestCase
{
    private const CADASTRO = ['document' => '11222333000181', 'phone' => '(45) 3025-1234', 'website' => 'https://silva.adv.br', 'oabNumber' => 'PR 1234', 'ccm' => '998877'];

    /** @return array{sa: array, id: string} */
    private function escritorio(array $dados = []): array
    {
        $id = $this->createTenantWithOwner()['tenant']->id;
        Tenant::admin()->findOrFail($id)->update($dados);

        return ['sa' => $this->createSuperAdmin(), 'id' => $id];
    }

    public function test_salvar_so_as_observacoes_mantem_o_cadastro(): void
    {
        ['sa' => $sa, 'id' => $id] = $this->escritorio(self::CADASTRO);
        $sa['client']->patch("/superadmin/tenants/$id", ['internalNotes' => 'Ligar em janeiro'])->assertStatus(200);
        $this->assertSame(self::CADASTRO + ['internalNotes' => 'Ligar em janeiro'], Tenant::admin()->findOrFail($id)->only([...array_keys(self::CADASTRO), 'internalNotes']));
        $this->assertSame(['internalNotes' => 'Ligar em janeiro'], AuditLog::admin()->where('entityId', $id)->where('action', 'tenant.update')->firstOrFail()->after);
    }

    public function test_editar_o_cadastro_mantem_as_observacoes_e_apaga_o_que_veio_vazio(): void
    {
        ['sa' => $sa, 'id' => $id] = $this->escritorio(self::CADASTRO + ['internalNotes' => 'Cliente antigo']);
        $sa['client']->patch("/superadmin/tenants/$id", ['name' => 'Silva Advocacia', 'document' => '', 'oabNumber' => 'PR 1234', 'ccm' => '', 'phone' => '', 'website' => '', 'email' => ''])->assertStatus(200);
        $t = Tenant::admin()->findOrFail($id);
        $this->assertSame('Cliente antigo', $t->internalNotes);
        $this->assertSame(['document' => null, 'oabNumber' => 'PR 1234', 'ccm' => null, 'phone' => null, 'website' => null, 'email' => null], $t->only(['document', 'oabNumber', 'ccm', 'phone', 'website', 'email']));
        $sa['client']->patch("/superadmin/tenants/$id", ['internalNotes' => ''])->assertStatus(200);
        $this->assertNull(Tenant::admin()->findOrFail($id)->internalNotes);
        // Campo preenchido errado continua recusado.
        $sa['client']->patch("/superadmin/tenants/$id", ['document' => '123'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'document');
    }

    public function test_o_cadastro_novo_continua_aceitando_os_campos_opcionais_ausentes(): void
    {
        $sa = $this->createSuperAdmin();
        $r = $sa['client']->post('/superadmin/tenants', ['name' => 'Oliveira Advocacia', 'planCode' => 'PROFISSIONAL', 'initialState' => ['mode' => 'TRIAL'], 'owner' => ['mode' => 'INVITE', 'name' => 'Carlos Oliveira', 'email' => 'titular-'.self::uid().'@teste.local']]);
        $this->assertSame(201, $r->status(), $r->getContent());
        $this->assertSame(['document' => null, 'phone' => null, 'internalNotes' => null], Tenant::admin()->findOrFail($r->json('id'))->only(['document', 'phone', 'internalNotes']));
    }

    public function test_editar_mantem_o_cep_que_o_escritorio_cadastrou(): void
    {
        $endereco = ['type' => 'BUSINESS', 'zipCode' => '01310-100', 'street' => 'Avenida Paulista', 'number' => '1000', 'district' => 'Bela Vista', 'complement' => null, 'city' => 'São Paulo', 'state' => 'SP', 'country' => 'Brasil'];
        ['sa' => $sa, 'id' => $id] = $this->escritorio(['address' => $endereco]);
        $gravado = static fn () => Tenant::admin()->findOrFail($id)->address;
        // A tela devolve o endereço inteiro; quem manda só uma parte não apaga o resto.
        $sa['client']->patch("/superadmin/tenants/$id", ['address' => ['number' => '1500'] + $endereco])->assertStatus(200);
        $this->assertEquals(['number' => '1500'] + $endereco, $gravado());
        $sa['client']->patch("/superadmin/tenants/$id", ['address' => ['city' => 'Campinas']])->assertStatus(200);
        $this->assertEquals(['number' => '1500', 'city' => 'Campinas'] + $endereco, $gravado());
        $sa['client']->patch("/superadmin/tenants/$id", ['address' => ['zipCode' => '']])->assertStatus(200);
        $this->assertNull($gravado()['zipCode']);
    }

    public function test_cep_mandado_ou_gravado_com_o_nome_antigo_passa_ao_campo_que_todos_leem(): void
    {
        ['sa' => $sa, 'id' => $id] = $this->escritorio(['address' => ['postalCode' => '80010-000', 'city' => 'Curitiba']]);
        $r = $sa['client']->patch("/superadmin/tenants/$id", ['address' => ['state' => 'PR']])->assertStatus(200);
        $this->assertEquals(['zipCode' => '80010-000', 'city' => 'Curitiba', 'state' => 'PR'], $r->json('address'));
        $r = $sa['client']->patch("/superadmin/tenants/$id", ['address' => ['postalCode' => '80020-000']])->assertStatus(200);
        $this->assertSame('80020-000', $r->json('address.zipCode'));
    }

    public function test_editar_escritorio_sem_endereco_nao_cria_um_endereco_vazio(): void
    {
        ['sa' => $sa, 'id' => $id] = $this->escritorio(['address' => null]);
        $sa['client']->patch("/superadmin/tenants/$id", ['phone' => '(45) 3025-1234', 'address' => ['city' => '']])->assertStatus(200);
        $this->assertNull(Tenant::admin()->findOrFail($id)->address);
    }
}
