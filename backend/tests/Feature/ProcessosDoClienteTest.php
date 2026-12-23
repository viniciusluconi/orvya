<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Movement;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Filtro "Cliente": o processo sem nenhuma parte marcada como cliente (importado) aparece para quem é parte nele. */
class ProcessosDoClienteTest extends TestCase
{
    public function test_filtro_acha_processo_sem_cliente_marcado_e_nao_o_de_outro_cliente(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $contact = static fn (string $name) => Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'COMPANY', 'name' => $name, 'createdById' => $t['user']->id]);
        [$bank, $other] = [$contact('Banco do Teste'), $contact('Outro Cliente')];
        $matter = static function (array $parties) use ($t, $tenantId) {
            $m = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'x', 'instance' => 'FIRST', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
            foreach ($parties as [$c, $isClient]) {
                MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'contactId' => $c->id, 'isClient' => $isClient]);
            }
            Movement::admin()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => '<p>Andamento</p>']);

            return $m->id;
        };
        $marked = $matter([[$bank, true], [$other, false]]);
        $imported = $matter([[$bank, false], [$other, false]]);
        $opponent = $matter([[$bank, false], [$other, true]]);

        $ids = static function (string ...$clients) use ($t) {
            $found = array_column($t['client']->post('/matters/search', ['clientIds' => $clients])->assertOk()->json('items'), 'id');
            sort($found);

            return $found;
        };
        $sorted = static function (string ...$list) {
            sort($list);

            return $list;
        };
        $this->assertSame($sorted($marked, $imported), $ids($bank->id));
        $this->assertSame($sorted($imported, $opponent), $ids($other->id));
        $this->assertSame($sorted($marked, $imported, $opponent), $ids($bank->id, $other->id));

        // O mesmo filtro nos números dos painéis.
        $o = $t['client']->get("/dashboards/overview?clientId={$bank->id}")->assertOk();
        $this->assertSame([2, 2], [$o->json('movement.active'), $o->json('movement.withMovement')]);
        $weekly = $o->json('movement.weekly');
        $this->assertSame(2, end($weekly)['count']);
    }
}
