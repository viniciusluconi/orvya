<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\Tag;
use Illuminate\Support\Facades\DB as Database;
use Tests\TestCase;

/** Etiquetas do escritório: cadastro nas Configurações, ficha, filtro das listas, "Etiquetar" em lote e isolamento. */
class TagsTest extends TestCase
{
    private function contact(array $t, ?string $name = null): Contact
    {
        return Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name ?? 'Contato '.self::uid(), 'isClient' => true, 'createdById' => $t['user']->id]);
    }

    private function matter(array $t, array $extra = []): Matter
    {
        return Matter::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Caso '.self::uid(), 'status' => 'ACTIVE', 'visibility' => 'PUBLIC', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
    }

    private function tag(array $t, string $name, string $color = 'blue'): string
    {
        $res = $t['client']->post('/tags', ['name' => $name, 'color' => $color]);
        $this->assertSame(201, $res->getStatusCode(), $res->getContent());

        return $res->json('id');
    }

    public function test_cadastro_com_nome_unico_cor_da_paleta_e_so_para_administrador(): void
    {
        $t = $this->createTenantWithOwner();
        $vip = $this->tag($t, 'VIP', 'amber');
        $t['client']->post('/tags', ['name' => 'vip', 'color' => 'red'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'name');
        $t['client']->post('/tags', ['name' => 'Indicação', 'color' => '#ff0000'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'color');
        $t['client']->post('/tags', ['name' => '  ', 'color' => 'red'])->assertStatus(422);
        $t['client']->put("/tags/$vip", ['name' => 'Cliente VIP', 'color' => 'green'])->assertStatus(200)->assertJsonPath('name', 'Cliente VIP');

        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $member['client']->post('/tags', ['name' => 'Outra', 'color' => 'red'])->assertStatus(403);
        $member['client']->put("/tags/$vip", ['name' => 'X', 'color' => 'red'])->assertStatus(403);
        $member['client']->del("/tags/$vip")->assertStatus(403);
        $list = $member['client']->get('/tags')->assertStatus(200)->json();
        $this->assertSame([['id' => $vip, 'name' => 'Cliente VIP', 'color' => 'green', 'usage' => ['CONTACT' => 0, 'MATTER' => 0, 'CONSULTATION' => 0]]], $list);
    }

    public function test_ficha_lista_filtro_e_exclusao_da_etiqueta(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        $vip = $this->tag($t, 'VIP');
        $urgent = $this->tag($t, 'Urgente', 'red');
        $a = $this->contact($t, 'Ana '.self::uid());
        $b = $this->contact($t, 'Bruno '.self::uid());
        $client->put('/tags/assign', ['entity' => 'CONTACT', 'id' => $a->id, 'tagIds' => [$vip, $urgent]])->assertStatus(200)->assertJsonPath('tagIds', [$vip, $urgent]);
        $client->put('/tags/assign', ['entity' => 'CONTACT', 'id' => $b->id, 'tagIds' => ['inexistente']])->assertStatus(422);

        $detail = $client->get("/contacts/{$a->id}")->assertStatus(200);
        $this->assertSame(['VIP', 'Urgente'], array_column($detail->json('tags'), 'name'));
        $filtered = $client->get("/contacts?tagIds=$urgent")->assertStatus(200);
        $this->assertSame([$a->id], array_column($filtered->json('items'), 'id'));
        $this->assertSame([['id' => $urgent, 'name' => 'Urgente', 'color' => 'red'], ['id' => $vip, 'name' => 'VIP', 'color' => 'blue']], array_reverse($filtered->json('items.0.tags')));
        $this->assertSame(2, $client->get('/contacts')->json('total'));
        $this->assertSame(1, $client->get('/tags')->json('1.usage.CONTACT'));

        $m = $this->matter($t);
        $client->put('/tags/assign', ['entity' => 'MATTER', 'id' => $m->id, 'tagIds' => [$vip]])->assertStatus(200);
        $this->assertSame([$m->id], array_column($client->post('/matters/search', ['tagIds' => [$vip], 'status' => 'ALL'])->json('items'), 'id'));
        $this->assertSame('VIP', $client->post('/matters/search', ['tagIds' => [$vip]])->json('items.0.tags.0.name'));
        $this->assertSame([], $client->post('/matters/search', ['tagIds' => [$urgent]])->json('items'));
        $this->assertSame([$vip], $client->get("/matters/{$m->id}")->json('tagIds'));

        // Excluir a etiqueta a tira de todos os registros.
        $client->del("/tags/$vip")->assertStatus(204);
        $this->assertSame([$urgent], Contact::admin()->find($a->id)->tagIds);
        $this->assertSame([], Matter::admin()->find($m->id)->tagIds);
        $this->assertSame([], $client->get("/matters/{$m->id}")->json('tags'));
    }

    public function test_etiquetar_em_lote_acrescenta_tira_e_respeita_a_visibilidade(): void
    {
        $t = $this->createTenantWithOwner();
        $vip = $this->tag($t, 'VIP');
        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $public = $this->matter($t);
        $private = $this->matter($t, ['visibility' => 'PRIVATE']);
        $res = $member['client']->post('/tags/apply', ['entity' => 'MATTER', 'ids' => [$public->id, $private->id, 'nao-existe'], 'tagIds' => [$vip]]);
        $res->assertStatus(200);
        $this->assertSame([$public->id], $res->json('updated'));
        $this->assertSame([$private->id, 'nao-existe'], array_column($res->json('failed'), 'id'));
        $this->assertSame([$vip], Matter::admin()->find($public->id)->tagIds);
        $this->assertSame([], Matter::admin()->find($private->id)->tagIds);
        // Repetir não duplica; REMOVE tira.
        $member['client']->post('/tags/apply', ['entity' => 'MATTER', 'ids' => [$public->id], 'tagIds' => [$vip]])->assertStatus(200);
        $this->assertSame([$vip], Matter::admin()->find($public->id)->tagIds);
        $member['client']->post('/tags/apply', ['entity' => 'MATTER', 'ids' => [$public->id], 'tagIds' => [$vip], 'mode' => 'REMOVE'])->assertStatus(200);
        $this->assertSame([], Matter::admin()->find($public->id)->tagIds);

        $c = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true, 'createdById' => $t['user']->id]);
        $cons = $t['client']->post('/consultations', ['clientIds' => [$c->id], 'subject' => 'Inventário', 'noteHtml' => '<p>Primeiro</p>'])->json('id');
        $t['client']->post('/tags/apply', ['entity' => 'CONSULTATION', 'ids' => [$cons], 'tagIds' => [$vip]])->assertStatus(200)->assertJsonPath('updated', [$cons]);
        $this->assertSame([$cons], array_column($t['client']->get("/consultations?tagIds=$vip")->json('items'), 'id'));
        $this->assertSame('VIP', $t['client']->get("/consultations/$cons")->json('tags.0.name'));
        $this->assertSame([$vip], Consultation::admin()->find($cons)->tagIds);
        $t['client']->post('/tags/apply', ['entity' => 'CONTACT', 'ids' => [$c->id], 'tagIds' => []])->assertStatus(422);
    }

    public function test_etiqueta_de_outro_escritorio_nao_e_aceita_nem_lida(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $tagA = $this->tag($a, 'Do escritório A');
        $contactB = $this->contact($b);
        $b['client']->put('/tags/assign', ['entity' => 'CONTACT', 'id' => $contactB->id, 'tagIds' => [$tagA]])->assertStatus(422);
        $b['client']->put("/tags/$tagA", ['name' => 'Invadida', 'color' => 'red'])->assertStatus(404);
        $b['client']->del("/tags/$tagA")->assertStatus(404);
        $this->assertSame([], $b['client']->get('/tags')->json());
        $a['client']->put('/tags/assign', ['entity' => 'CONTACT', 'id' => $contactB->id, 'tagIds' => [$tagA]])->assertStatus(404);
        // RLS: o papel de runtime no escritório B não enxerga a etiqueta do A.
        $seen = Ctx::runAsTenant($b['tenant']->id, static fn () => Db::tx(static fn () => Database::connection('pgsql')->table('Tag')->where('id', $tagA)->count()));
        $this->assertSame(0, $seen);
        $this->assertSame('Do escritório A', Tag::admin()->find($tagA)->name);
    }

    public function test_mesclar_contatos_une_as_etiquetas(): void
    {
        $t = $this->createTenantWithOwner();
        $vip = $this->tag($t, 'VIP');
        $ind = $this->tag($t, 'Indicação', 'green');
        $keep = $this->contact($t);
        $other = $this->contact($t);
        $t['client']->put('/tags/assign', ['entity' => 'CONTACT', 'id' => $keep->id, 'tagIds' => [$vip]])->assertStatus(200);
        $t['client']->put('/tags/assign', ['entity' => 'CONTACT', 'id' => $other->id, 'tagIds' => [$ind, $vip]])->assertStatus(200);
        $t['client']->post('/contacts/merge', ['keepId' => $keep->id, 'mergeIds' => [$other->id]])->assertStatus(200);
        $this->assertSame([$vip, $ind], Contact::admin()->find($keep->id)->tagIds);
    }
}
