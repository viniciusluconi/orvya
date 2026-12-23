<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Honorary;
use App\Models\Membership;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Edição de honorários e despesas: vínculos que não mudaram, campos obrigatórios e honorário com % no êxito. */
class HonorariosEdicaoTest extends TestCase
{
    use FinancialFixtures;

    /** Honorário fixo e despesa no mesmo processo. @return array<string, mixed> */
    private function itens(string $visibility = 'PUBLIC'): array
    {
        $o = $this->office();
        $o['matter'] = $this->newCase($o['tenant']->id, $o['user']->id, $visibility);
        $links = ['matterId' => $o['matter']->id, 'clientId' => $o['contact']->id, 'responsibleId' => $o['user']->id];
        $o['links'] = $links;
        $o['hon'] = $o['client']->post('/honoraries', ['items' => [['dueDate' => '2026-11-10', 'value' => '1000', 'description' => 'Entrada']]] + $links)->assertStatus(201)->json(0);
        $o['exp'] = $o['client']->post('/expenses', ['items' => [['date' => '2026-11-10', 'value' => '50', 'description' => 'Custas']]] + $links)->assertStatus(201)->json(0);

        return $o;
    }

    public function test_edita_item_de_processo_que_a_pessoa_nao_ve_sem_trocar_o_processo(): void
    {
        $o = $this->itens('PRIVATE');
        ['client' => $finance] = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        $finance->put("/honoraries/{$o['hon']['id']}", ['value' => '900', 'consultationId' => null] + $o['links'])->assertOk()->assertJsonPath('value', '900')->assertJsonPath('matterId', $o['matter']->id);
        $finance->put("/expenses/{$o['exp']['id']}", ['value' => '45', 'consultationId' => null] + $o['links'])->assertOk()->assertJsonPath('value', '45')->assertJsonPath('matterId', $o['matter']->id);

        // Trocar por outro processo que a pessoa não vê continua recusado.
        $other = $this->newCase($o['tenant']->id, $o['user']->id, 'PRIVATE');
        foreach (["/honoraries/{$o['hon']['id']}", "/expenses/{$o['exp']['id']}"] as $path) {
            $this->assertSame(['matterId'], self::fieldPaths($finance->put($path, ['matterId' => $other->id])->assertStatus(422)), $path);
        }
    }

    public function test_edita_item_de_cliente_na_lixeira_e_de_responsavel_que_saiu(): void
    {
        $o = $this->itens();
        ['user' => $gone] = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER');
        $paths = ["/honoraries/{$o['hon']['id']}", "/expenses/{$o['exp']['id']}"];
        foreach ($paths as $path) {
            $o['client']->put($path, ['responsibleId' => $gone->id])->assertOk();
        }
        Membership::admin()->where('tenantId', $o['tenant']->id)->where('userId', $gone->id)->update(['status' => 'INACTIVE']);
        Contact::admin()->where('id', $o['contact']->id)->update(['deletedAt' => Carbon::now()]);
        foreach ($paths as $path) {
            $o['client']->put($path, ['description' => 'Corrigido', 'responsibleId' => $gone->id] + $o['links'])->assertOk()->assertJsonPath('description', 'Corrigido')->assertJsonPath('responsibleId', $gone->id);
        }

        // Voltar a escolher quem saiu, ou um cliente na lixeira, segue recusado.
        $trashed = Contact::admin()->create(['tenantId' => $o['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Na lixeira', 'createdById' => $o['user']->id, 'deletedAt' => Carbon::now()]);
        foreach ($paths as $path) {
            $o['client']->put($path, ['responsibleId' => $o['user']->id])->assertOk();
            $this->assertSame(['responsibleId'], self::fieldPaths($o['client']->put($path, ['responsibleId' => $gone->id])->assertStatus(422)), $path);
            $this->assertSame(['clientId'], self::fieldPaths($o['client']->put($path, ['clientId' => $trashed->id])->assertStatus(422)), $path);
        }
        $this->assertSame($o['contact']->id, Honorary::admin()->find($o['hon']['id'])->clientId);
    }
}
