<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Models\Contact;
use Tests\TestCase;

/** "Etiquetar" em lote disputado por processos de verdade: a etiqueta gravada por outro não some. */
class TagsConcorrenciaTest extends TestCase
{
    use ConcorrenciaReal;

    protected function setUp(): void
    {
        parent::setUp();
        $this->startServer();
    }

    protected function tearDown(): void
    {
        $this->stopServer();
        parent::tearDown();
    }

    public function test_etiquetar_em_lote_espera_a_gravacao_concorrente_e_soma_as_etiquetas(): void
    {
        $t = $this->createTenantWithOwner();
        $vip = $t['client']->post('/tags', ['name' => 'VIP', 'color' => 'blue'])->assertStatus(201)->json('id');
        $urgent = $t['client']->post('/tags', ['name' => 'Urgente', 'color' => 'red'])->assertStatus(201)->json('id');
        $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Contato '.self::uid(), 'isClient' => true, 'createdById' => $t['user']->id]);
        // O teste trava o contato e grava "Urgente" na própria transação; o lote, que acrescenta "VIP", para na leitura
        // travada e só calcula a soma depois da liberação. Sem a trava, ele leria a lista vazia e apagaria "Urgente".
        $this->hold('SELECT id FROM "Contact" WHERE id = ? FOR UPDATE', [$contact->id]);
        $this->fire($this->request($t['client'], 'POST', '/tags/apply', ['entity' => 'CONTACT', 'ids' => [$contact->id], 'tagIds' => [$vip]]), lockType: 'transactionid');
        Db::admin()->update('UPDATE "Contact" SET "tagIds" = ARRAY[?]::text[] WHERE id = ?', [$urgent, $contact->id]);
        $this->release();
        $responses = $this->finish();
        $this->assertSame([200], self::statuses($responses), json_encode($responses));
        $this->assertSame([$urgent, $vip], Contact::admin()->findOrFail($contact->id)->tagIds);
    }
}
