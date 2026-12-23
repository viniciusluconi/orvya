<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Matter;
use App\Models\Tenant;
use App\Modules\Contacts\PartyDocuments;
use App\Modules\Efi\EfiGateway;
use App\Modules\Efi\EfiPixGateway;
use App\Modules\Subscription\Schemas as SubscriptionSchemas;
use Tests\TestCase;

/** O CNPJ alfanumérico (IN RFB 2.229/2024) vale em todo lugar em que o numérico vale: cadastro, buscas, planilhas e cobrança. */
class CnpjAlfanumericoTest extends TestCase
{
    /** Exemplo publicado pela Receita Federal. */
    private const TYPED = '12.abc.345/01de-35';

    private const STORED = '12ABC34501DE35';

    private const SHOWN = '12.ABC.345/01DE-35';

    public function test_cadastro_busca_duplicado_e_exportacao(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $created = $c->post('/contacts', ['kind' => 'COMPANY', 'name' => 'Empresa Nova', 'documents' => ['cnpj' => self::TYPED]]);
        $created->assertStatus(201);
        $id = $created->json('id');
        $this->assertSame(self::STORED, $c->get("/contacts/$id")->json('documents.cnpj'));
        $c->post('/contacts', ['kind' => 'COMPANY', 'name' => 'Errada', 'documents' => ['cnpj' => '12.ABC.345/01DE-36']])->assertStatus(422);

        foreach ([self::TYPED, '12.ABC.345', self::STORED, 'abc34501'] as $term) {
            $this->assertSame([$id], array_column($c->get('/contacts?q='.rawurlencode($term))->json('items'), 'id'), $term);
            $this->assertContains($id, array_column($c->get('/search?type=contact&q='.rawurlencode($term))->json(), 'id'), $term);
        }
        // Campo "Nome, CPF ou CNPJ" das telas.
        $this->assertSame([$id], array_column($c->get('/suggest?type=contact&q='.rawurlencode(self::TYPED))->assertOk()->json(), 'id'));
        $this->assertSame([$id], array_column($c->get('/contacts/duplicates?document='.rawurlencode(self::TYPED))->json(), 'id'));
    }

    public function test_planilhas_de_contatos_e_de_processos(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $r = $c->upload('/contacts/import', 'file', "nome,cpf_cnpj\nEmpresa Nova,".self::TYPED."\nErrada,12.ABC.345/01DE-36\n", 'contatos.csv')->assertOk();
        $this->assertSame([1, 1], [$r->json('created'), count($r->json('errors'))]);
        $contact = Contact::admin()->where('tenantId', $tenant->id)->sole();
        $this->assertSame(['COMPANY', self::STORED], [$contact->kind, $contact->documents['cnpj']]);
        $c->upload('/matters/import', 'file', "numero_cnj;cliente;cpf_cnpj\n10001236420268260100;Outro nome;".self::SHOWN."\n", 'processos.csv')->assertOk()->assertJsonPath('created', 1);
        $this->assertSame(1, Contact::admin()->where('tenantId', $tenant->id)->count());
        $this->assertSame($contact->id, Matter::admin()->where('tenantId', $tenant->id)->with('parties')->sole()->parties->sole()->contactId);
    }

    public function test_planilha_com_o_rotulo_grudado_no_cpf(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $c->upload('/contacts/import', 'file', "nome,cpf_cnpj\nMaria,CPF52998224725\n", 'contatos.csv')->assertOk()->assertJsonPath('created', 1);
        $contact = Contact::admin()->where('tenantId', $tenant->id)->sole();
        $this->assertSame(['PERSON', '52998224725'], [$contact->kind, $contact->documents['cpf']]);
    }

    public function test_escritorio_cobranca_e_partes_do_tribunal(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $sa] = $this->createSuperAdmin();
        Tenant::admin()->where('id', $tenant->id)->update(['document' => self::STORED]);
        $this->assertContains($tenant->id, array_column($sa->get('/superadmin/tenants?q='.rawurlencode('12.abc.345/01de'))->assertOk()->json('data'), 'id'));
        $this->assertContains($tenant->id, array_column($sa->get('/superadmin/search?q='.rawurlencode(self::TYPED))->assertOk()->json('tenants'), 'id'));

        $customer = SubscriptionSchemas::billingCustomer()->parse(['name' => 'Empresa', 'cpfCnpj' => self::TYPED, 'email' => 'a@teste.local']);
        $this->assertSame(self::STORED, $customer['cpfCnpj']);
        $this->assertSame(self::STORED, EfiGateway::efiCustomer(['name' => 'Empresa', 'document' => self::SHOWN])['juridical_person']['cnpj']);
        $this->assertSame('12.ABC.345/****-**', EfiPixGateway::maskDocument(self::STORED));
        $this->assertSame(['cnpj', self::STORED], PartyDocuments::of(['document' => self::STORED]));
    }
}
