<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Portal do Cliente (test/portal.api.test.ts). */
class PortalTest extends TestCase
{
    private function setUpPortal(): array
    {
        $owner = $this->createTenantWithOwner();
        $t = $owner['tenant']->id;
        $u = $owner['user']->id;
        $contact = static fn (string $name) => Contact::admin()->create(['tenantId' => $t, 'kind' => 'PERSON', 'name' => "$name ".self::uid(), 'isClient' => true, 'createdById' => $u]);
        $a = $contact('Cliente A');
        $b = $contact('Cliente B');
        $matter = static function (Contact $c, string $title) use ($t, $u) {
            $m = Matter::admin()->create(['tenantId' => $t, 'type' => 'LAWSUIT', 'title' => "$title ".self::uid(), 'responsibleId' => $u, 'createdById' => $u]);
            MatterParty::admin()->create(['tenantId' => $t, 'matterId' => $m->id, 'contactId' => $c->id, 'isClient' => true]);

            return $m;
        };
        $m1 = $matter($a, 'Processo A');
        $m2 = $matter($b, 'Processo B');
        foreach ([['<p>Sentença publicada</p>', true], ['<p>Nota interna</p>', false]] as [$html, $share]) {
            Movement::admin()->create(['tenantId' => $t, 'matterId' => $m1->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => $html, 'shareWithClient' => $share]);
        }
        Activity::admin()->create(['tenantId' => $t, 'type' => 'HEARING', 'title' => 'Audiência de conciliação', 'startAt' => Carbon::now()->addDays(7), 'responsibleId' => $u, 'createdById' => $u, 'matterId' => $m1->id]);
        $document = static fn (string $description, bool $share) => Document::admin()->create(['tenantId' => $t, 'kind' => 'LINK', 'description' => $description, 'url' => 'https://exemplo.com.br/doc', 'matterId' => $m1->id, 'shareWithClient' => $share, 'responsibleId' => $u, 'createdById' => $u]);
        $doc = $document('Procuração', true);
        $hidden = $document('Interno', false);
        $bill = static fn (Contact $c, int $number, string $value, ?string $url) => Bill::admin()->create(['tenantId' => $t, 'number' => $number, 'clientId' => $c->id, 'issueDate' => Carbon::parse('2026-10-01', 'UTC'), 'dueDate' => Carbon::parse('2026-10-30', 'UTC'), 'grossValue' => $value, 'netValue' => $value, 'taxes' => [], 'status' => 'OPEN', 'boletoUrl' => $url]);
        $bill($a, 1, '1500.00', 'https://exemplo.com.br/boleto');
        $bill($b, 2, '99.00', null);
        $pu = User::admin()->create(['email' => 'portal-'.self::uid().'@teste.local', 'name' => 'Cliente Portal', 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now()]);
        Membership::admin()->create(['tenantId' => $t, 'userId' => $pu->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'isCustomerPortal' => true, 'contactId' => $a->id]);

        return ['owner' => $owner, 'portal' => $this->clientFor($pu->id, $t, 'PORTAL'), 'm1' => $m1, 'm2' => $m2, 'doc' => $doc, 'hidden' => $hidden, 'clientA' => $a];
    }

    /** "Compartilhar com clientes" separa o que algum cliente vê do que só ficou marcado, sem cliente ou sem portal. */
    public function test_compartilhar_diz_quais_documentos_nenhum_cliente_ve(): void
    {
        ['owner' => $owner, 'portal' => $portal, 'm1' => $m1, 'm2' => $m2, 'clientA' => $a] = $this->setUpPortal();
        $c = $owner['client'];
        $link = static fn (string $name, array $links) => $c->post('/documents/link', ['description' => $name, 'url' => 'https://exemplo.com.br/doc'] + $links)->assertCreated()->json('id');
        $byMatter = $link('Do processo do cliente', ['matterId' => $m1->id]);
        $byContact = $link('Do cadastro do cliente', ['contactId' => $a->id]);
        $noPortal = $link('De cliente sem portal', ['matterId' => $m2->id]);
        $loose = $link('Sem cliente nem processo', []);

        $res = $c->post('/documents/batch', ['ids' => [$byMatter, $byContact, $noPortal, $loose], 'action' => 'SHARE'])->assertCreated();
        $this->assertEqualsCanonicalizing([$byMatter, $byContact, $noPortal, $loose], $res->json('updated'));
        $this->assertEqualsCanonicalizing([$noPortal, $loose], $res->json('unseen'));

        $rows = array_column($c->get('/documents?limit=30')->assertOk()->json('items'), 'clientCanView', 'id');
        $this->assertSame([true, true, false, false], [$rows[$byMatter], $rows[$byContact], $rows[$noPortal], $rows[$loose]]);
        // A mesma conta do que o portal entrega.
        $seen = [...array_column($portal->get("/portal/matters/{$m1->id}")->json('documents'), 'id'), ...array_column($portal->get('/portal/documents')->json(), 'id')];
        $this->assertContains($byMatter, $seen);
        $this->assertContains($byContact, $seen);
        $this->assertNotContains($noPortal, $seen);

        Membership::admin()->where('contactId', $a->id)->update(['status' => 'INACTIVE']);
        $this->assertFalse($c->get("/documents/$byContact")->json('clientCanView'));
        $this->assertNull($c->post('/documents/batch', ['ids' => [$byContact], 'action' => 'UNSHARE'])->json('unseen'));
    }

    public function test_cliente_ve_apenas_o_que_e_seu(): void
    {
        ['portal' => $portal, 'm1' => $m1, 'm2' => $m2, 'doc' => $doc, 'hidden' => $hidden] = $this->setUpPortal();
        $this->assertStringContainsString('Cliente A', $portal->get('/portal/me')->json('contact.name'));
        $list = $portal->get('/portal/matters');
        $this->assertSame(200, $list->status(), $list->getContent());
        $this->assertSame([$m1->id], array_column($list->json(), 'id'));
        $this->assertSame(1, $list->json('0.sharedMovements'));
        $this->assertSame(404, $portal->get("/portal/matters/{$m2->id}")->status());
        $detail = $portal->get("/portal/matters/{$m1->id}");
        $this->assertSame(200, $detail->status(), $detail->getContent());
        $this->assertCount(1, $detail->json('movements'));
        $this->assertSame('<p>Sentença publicada</p>', $detail->json('movements.0.contentHtml'));
        $this->assertCount(1, $detail->json('hearings'));
        $this->assertSame([$doc->id], array_column($detail->json('documents'), 'id'));
        $this->assertSame(302, $portal->get("/portal/documents/{$doc->id}/download")->status());
        $this->assertSame(404, $portal->get("/portal/documents/{$hidden->id}/download")->status());
        $invoices = $portal->get('/portal/invoices');
        $this->assertCount(1, $invoices->json());
        $this->assertSame(1, $invoices->json('0.number'));
        $this->assertSame('https://exemplo.com.br/boleto', $invoices->json('0.boletoUrl'));
        $this->assertTrue($invoices->json('0.overdue'));
        $this->assertIsArray($portal->get('/portal/news')->json());
    }

    public function test_documentos_fora_dos_processos_do_cliente_aparecem_na_lista_do_portal(): void
    {
        ['portal' => $portal, 'owner' => $owner, 'm1' => $m1, 'm2' => $m2, 'clientA' => $a] = $this->setUpPortal();
        $t = $owner['tenant']->id;
        $u = $owner['user']->id;
        $other = Contact::admin()->create(['tenantId' => $t, 'kind' => 'PERSON', 'name' => 'Outro '.self::uid(), 'createdById' => $u]);
        $doc = static fn (string $description, array $links, bool $share = true) => Document::admin()->create(['tenantId' => $t, 'kind' => 'LINK', 'description' => $description, 'url' => 'https://exemplo.com.br/'.self::uid(), 'shareWithClient' => $share, 'responsibleId' => $u, 'createdById' => $u] + $links)->id;
        $contactOnly = $doc('Contrato de honorários', ['contactId' => $a->id]);
        $doc('Rascunho interno', ['contactId' => $a->id], false);
        $doc('Petição do processo', ['contactId' => $a->id, 'matterId' => $m1->id]); // já aparece no cartão do processo
        $otherMatter = $doc('Laudo de outro processo', ['contactId' => $a->id, 'matterId' => $m2->id]); // processo em que A não é cliente
        $doc('Documento de outra pessoa', ['contactId' => $other->id]);
        $list = $portal->get('/portal/documents');
        $list->assertOk();
        $this->assertEqualsCanonicalizing([$contactOnly, $otherMatter], array_column($list->json(), 'id'));
        $this->assertSame('Contrato de honorários', collect($list->json())->firstWhere('id', $contactOnly)['description']);
        $this->assertSame(302, $portal->get("/portal/documents/$contactOnly/download")->status());
        // Sessão do app não usa as rotas do portal.
        $owner['client']->get('/portal/documents')->assertStatus(404);
    }

    public function test_documento_padrao_sem_arquivo_vira_pdf(): void
    {
        ['portal' => $portal, 'owner' => $owner, 'm1' => $m1] = $this->setUpPortal();
        Http::fake(['*' => Http::response('%PDF-1.4 sintetico', 200, ['Content-Type' => 'application/pdf'])]);
        $doc = Document::admin()->create(['tenantId' => $owner['tenant']->id, 'kind' => 'STANDARD', 'description' => 'Contrato: final', 'contentHtml' => '<p>x</p>', 'matterId' => $m1->id, 'shareWithClient' => true, 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $response = $portal->get("/portal/documents/{$doc->id}/download");
        $this->assertSame(200, $response->getStatusCode(), (string) $response->getContent());
        $this->assertStringContainsString('Contrato', (string) $response->headers->get('content-disposition'));
        $this->assertStringNotContainsString(':', (string) preg_replace('/^.*filename/', '', (string) $response->headers->get('content-disposition')));
    }

    public function test_perfil_atualiza_o_proprio_contato(): void
    {
        ['portal' => $portal, 'clientA' => $a] = $this->setUpPortal();
        $response = $portal->put('/portal/profile', ['phones' => [['type' => 'MOBILE_PERSONAL', 'number' => '(11) 98888-7777']], 'emails' => [['type' => 'PERSONAL', 'address' => 'cliente@exemplo.com.br']], 'addresses' => []]);
        $this->assertSame(200, $response->status(), $response->getContent());
        $this->assertSame('(11) 98888-7777', Contact::admin()->find($a->id)->phones[0]['number']);
        $this->assertSame(422, $portal->put('/portal/profile', ['emails' => [['address' => 'invalido']]])->status());
        $this->assertSame('(11) 98888-7777', $portal->get('/portal/profile')->json('phones.0.number'));
    }

    public function test_isolamento_de_sessao(): void
    {
        ['portal' => $portal, 'owner' => $owner] = $this->setUpPortal();
        $this->assertSame(404, $owner['client']->get('/portal/matters')->status());
        $this->assertSame(404, $portal->get('/contacts')->status());
        $this->assertSame(404, $portal->get('/publications')->status());
    }
}
