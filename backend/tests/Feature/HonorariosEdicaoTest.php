<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Honorary;
use App\Models\Membership;
use App\Modules\Billing\BillingUtil;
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

    public function test_edicao_nao_deixa_o_honorario_sem_processo_nem_vencimento_nem_valor(): void
    {
        $o = $this->itens('PRIVATE');
        $path = "/honoraries/{$o['hon']['id']}";
        ['client' => $biller] = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessHonoraries' => true]);
        $biller->get($path)->assertStatus(404);
        foreach ([['matterId' => null, 'consultationId' => null], ['matterId' => null]] as $body) {
            $this->assertSame(['matterId'], self::fieldPaths($o['client']->put($path, $body)->assertStatus(422)));
        }
        $this->assertSame(['dueDate'], self::fieldPaths($o['client']->put($path, ['dueDate' => null])->assertStatus(422)));
        $this->assertSame(['value'], self::fieldPaths($o['client']->put($path, ['value' => null])->assertStatus(422)));
        // Sem o vínculo, o honorário de processo restrito passaria a aparecer para quem não vê o processo.
        $biller->get($path)->assertStatus(404);
        $h = Honorary::admin()->find($o['hon']['id']);
        $this->assertSame([$o['matter']->id, '2026-11-10', '1000'], [$h->matterId, $h->dueDate->format('Y-m-d'), $h->value]);

        // Trocar por outro processo e apagar o vínculo da despesa, que é opcional, continuam valendo.
        $case = $this->newCase($o['tenant']->id, $o['user']->id);
        $o['client']->put($path, ['matterId' => $case->id, 'consultationId' => null])->assertOk()->assertJsonPath('matterId', $case->id);
        $o['client']->put("/expenses/{$o['exp']['id']}", ['matterId' => null, 'consultationId' => null])->assertOk()->assertJsonPath('matterId', null);

        // Honorário antigo que já estava sem vínculo ainda pode ser corrigido.
        Honorary::admin()->where('id', $h->id)->update(['matterId' => null]);
        $o['client']->put($path, ['value' => '1100', 'matterId' => null, 'consultationId' => null])->assertOk()->assertJsonPath('value', '1100');
    }

    public function test_percentual_no_exito_apagado_na_edicao_e_recusado(): void
    {
        $o = $this->itens();
        $id = $o['client']->post('/honoraries', ['kind' => 'SUCCESS_PERCENTAGE', 'successPct' => 20, 'description' => '20% do proveito'] + $o['links'])->assertStatus(201)->json('0.id');
        $this->assertSame(['successPct'], self::fieldPaths($o['client']->put("/honoraries/$id", ['successPct' => null, 'description' => 'Outro texto'])->assertStatus(422)));
        $this->assertSame(['20', '20% do proveito'], array_values(Honorary::admin()->find($id)->only(['successPct', 'description'])));
        $o['client']->put("/honoraries/$id", ['successPct' => 12.5, 'dueDate' => null, 'value' => null])->assertOk()->assertJsonPath('successPct', '12.5')->assertJsonPath('status', 'PENDING_SUCCESS');
    }

    public function test_mensagens_do_percentual_e_da_descricao_sao_as_do_campo(): void
    {
        $o = $this->itens();
        $id = $o['client']->post('/honoraries', ['kind' => 'SUCCESS_PERCENTAGE', 'successPct' => 20, 'description' => '20% do proveito'] + $o['links'])->assertStatus(201)->json('0.id');
        $message = static fn ($response) => $response->assertStatus(422)->json('error.details.fieldErrors.0.message');
        foreach ([['0', 'Informe o percentual'], ['150', 'Percentual inválido'], ['1.2.3', 'Percentual inválido']] as [$pct, $expected]) {
            $this->assertSame($expected, $message($o['client']->put("/honoraries/$id", ['successPct' => $pct])), $pct);
        }
        $this->assertSame('Máximo de 1000 caracteres', $message($o['client']->post('/honoraries', ['kind' => 'SUCCESS_PERCENTAGE', 'successPct' => 20, 'description' => str_repeat('x', 1001)] + $o['links'])));
    }

    /** Êxito confirmado: o valor informado na edição leva o honorário para "A faturar" e, depois, para a fatura. */
    public function test_honorario_de_exito_com_valor_entra_na_fatura(): void
    {
        $o = $this->itens();
        $c = $o['client'];
        $id = $c->post('/honoraries', ['kind' => 'SUCCESS_PERCENTAGE', 'successPct' => 20, 'description' => '20% do proveito'] + $o['links'])->assertStatus(201)->json('0.id');
        $toBill = fn () => array_column($c->get("/financial/to-bill/{$o['contact']->id}")->assertOk()->json('honoraries'), 'id');
        $this->assertNotContains($id, $toBill());
        $c->put("/honoraries/$id", ['value' => '5000.00', 'dueDate' => self::today()])->assertOk()->assertJsonPath('status', 'TO_BILL')->assertJsonPath('successPct', '20');
        $this->assertContains($id, $toBill());
        // Valor apagado antes de faturar: volta a aguardar o êxito.
        $c->put("/honoraries/$id", ['value' => null, 'dueDate' => null])->assertOk()->assertJsonPath('status', 'PENDING_SUCCESS');
        $c->put("/honoraries/$id", ['value' => '5000.00', 'dueDate' => self::today()])->assertOk();
        $c->post('/financial/bills', ['clientId' => $o['contact']->id, 'honoraryIds' => [$id], 'dueDate' => self::today()])->assertStatus(201);
        $c->get("/honoraries/$id")->assertJsonPath('status', 'BILLED');
    }

    public function test_repeticao_mensal_mantem_o_ano_com_quatro_digitos(): void
    {
        $this->assertSame('0026-12-10', BillingUtil::addMonthsIso('0026-12-10', 0));
        $this->assertSame('0027-01-10', BillingUtil::addMonthsIso('0026-12-10', 1));
        $o = $this->itens();
        foreach ([['/honoraries', 'dueDate'], ['/expenses', 'date']] as [$path, $field]) {
            $res = $o['client']->post($path, ['items' => [[$field => '0026-12-10', 'value' => '10', 'description' => 'Ano digitado errado']]] + $o['links'])->assertStatus(422);
            $this->assertSame(["items.0.$field"], self::fieldPaths($res));
            $id = $o[$path === '/honoraries' ? 'hon' : 'exp']['id'];
            $this->assertSame([$field], self::fieldPaths($o['client']->put("$path/$id", [$field => '0026-12-10'])->assertStatus(422)));
        }
    }

    /** O formulário manda só o que a pessoa mudou: o que outra pessoa alterou nesse meio tempo continua valendo. */
    public function test_edicao_parcial_mantem_o_resto_e_sem_mudanca_nao_falha(): void
    {
        $o = $this->itens();
        foreach (["/honoraries/{$o['hon']['id']}", "/expenses/{$o['exp']['id']}"] as $path) {
            $o['client']->put($path, ['value' => '77'])->assertOk();
            $o['client']->put($path, ['description' => 'Texto novo'])->assertOk()->assertJsonPath('value', '77')->assertJsonPath('matterId', $o['matter']->id);
            $o['client']->put($path, [])->assertOk()->assertJsonPath('description', 'Texto novo')->assertJsonPath('value', '77');
        }
    }
}
