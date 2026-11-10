<?php

namespace Tests\Feature;

use Tests\TestCase;

class ContactsTest extends TestCase
{
    private function payload(array $extra = []): array
    {
        return $extra + ['name' => 'Contato '.self::uid(), 'kind' => 'PERSON', 'isClient' => true, 'documents' => ['cpf' => '529.982.247-25'], 'phones' => [['number' => '11999999999']], 'emails' => [['address' => 'Pessoa@Teste.Local']]];
    }

    public function test_cria_lista_e_le_contato_no_formato_do_contrato(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $created = $c->post('/contacts', $this->payload());
        $created->assertStatus(201);
        $body = $created->json();
        $this->assertSame('52998224725', $body['documents']['cpf']);
        $this->assertSame('pessoa@teste.local', $body['emails'][0]['address']);
        $this->assertSame('MOBILE_BUSINESS', $body['phones'][0]['type']);
        $this->assertNull($body['nickname']);
        $this->assertTrue($body['canEdit']);
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/', $body['createdAt']);
        $this->assertSame(25, strlen($body['id']));

        $list = $c->get('/contacts?limit=10');
        $list->assertOk();
        $this->assertSame(1, $list->json('total'));
        $this->assertSame(1, $list->json('totalAll'));
        $this->assertNull($list->json('nextCursor'));
        $this->assertSame(0, $list->json('items.0.notificationsCount'));
        $this->assertArrayNotHasKey('createdById', $list->json('items.0'));
    }

    public function test_validacao_devolve_field_errors_no_envelope_unico(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $r = $c->post('/contacts', ['kind' => 'PERSON', 'documents' => ['cpf' => '11111111111']]);
        $r->assertStatus(422);
        $this->assertSame('VALIDATION_ERROR', $r->json('error.code'));
        $this->assertSame('Revise os campos indicados', $r->json('error.message'));
        $fields = array_column($r->json('error.details.fieldErrors'), 'message', 'path');
        $this->assertSame('Obrigatório', $fields['name']);
        $this->assertSame('CPF inválido.', $fields['documents.cpf']);
        $this->assertStringStartsWith('req_', $r->json('error.requestId'));
    }

    public function test_registro_de_outro_escritorio_responde_404(): void
    {
        ['client' => $a] = $this->createTenantWithOwner();
        ['client' => $b] = $this->createTenantWithOwner();
        $id = $a->post('/contacts', $this->payload())->json('id');
        $b->get("/contacts/$id")->assertStatus(404)->assertJsonPath('error.code', 'NOT_FOUND');
        $b->put("/contacts/$id", $this->payload())->assertStatus(404);
        $this->assertSame(0, $b->get('/contacts')->json('total'));
    }

    public function test_exige_sessao_e_csrf(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $this->call('GET', '/api/v1/contacts', [], [], [], ['HTTP_ACCEPT' => 'application/json'])->assertStatus(401)->assertJsonPath('error.code', 'UNAUTHENTICATED');
        $this->call('POST', '/api/v1/contacts', [], ['orvya_csrf' => 'a'], [], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => 'b'])->assertStatus(403)->assertJsonPath('error.code', 'CSRF_INVALID');
        $this->assertNotNull($c);
    }

    public function test_permissoes_por_perfil_e_exclusao(): void
    {
        ['client' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $collaborator] = $this->addMember($tenant->id, 'COLLABORATOR');
        $id = $owner->post('/contacts', $this->payload())->json('id');
        $collaborator->put("/contacts/$id", $this->payload())->assertStatus(403);
        $collaborator->del("/contacts/$id")->assertStatus(403);
        $owner->del("/contacts/$id")->assertStatus(204);
        $owner->get("/contacts/$id")->assertStatus(404);
    }

    public function test_notificacoes_e_filtro_com_parametros_repetidos(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $a = $c->post('/contacts', $this->payload())->json('id');
        $b = $c->post('/contacts', $this->payload())->json('id');
        $c->post('/contacts', $this->payload());
        $c->post("/contacts/$a/notifications", ['type' => 'BILLS', 'email' => 'Cobranca@Teste.Local'])->assertStatus(201)->assertJsonPath('email', 'cobranca@teste.local');
        $c->post("/contacts/$a/notifications", ['type' => 'BILLS', 'email' => 'cobranca@teste.local'])->assertStatus(422);
        $this->assertSame(2, $c->get("/contacts?ids=$a&ids=$b")->json('total'));
        $this->assertSame(1, $c->get('/contacts?notifications=WITH')->json('total'));
        $this->assertSame(2, $c->get('/contacts?notifications=WITHOUT')->json('total'));
    }

    public function test_mesclagem_une_listas_e_marca_excluidos(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $keep = $c->post('/contacts', $this->payload(['phones' => [['number' => '1111']]]))->json('id');
        $other = $c->post('/contacts', $this->payload(['phones' => [['number' => '2222']], 'nickname' => 'Apelido']))->json('id');
        $r = $c->post('/contacts/merge', ['keepId' => $keep, 'mergeIds' => [$other]]);
        $r->assertOk();
        $this->assertCount(2, $r->json('contact.phones'));
        $c->get("/contacts/$other")->assertStatus(404);
    }

    public function test_exportacao_e_importacao(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $csv = "nome,tipo,cliente,cpf_cnpj,email,telefone\nFulano,pf,sim,52998224725,f@teste.local,1199\n,pf,,,,\nBeltrano,pf,,123,,\n";
        $r = $c->upload('/contacts/import', 'file', $csv, 'contatos.csv');
        $r->assertOk();
        $this->assertSame(1, $r->json('created'));
        $this->assertCount(2, $r->json('errors'));
        $this->assertStringContainsString('Beltrano', $r->json('rejectedCsv'));
        $x = $c->get('/contacts/export');
        $x->assertOk();
        $this->assertStringContainsString('spreadsheetml', $x->headers->get('Content-Type'));
        $this->assertStringStartsWith('PK', $x->getContent());
    }
}
