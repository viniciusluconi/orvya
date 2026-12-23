<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Models\FinancialAccount;
use App\Modules\Asaas\TenantAsaasService;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** Cadastros do Financeiro: motivo certo ao recusar a exclusão, uma só conta padrão, datas possíveis e credencial desfeita com a conta. */
class ContasFinanceirasTest extends TestCase
{
    use FinancialFixtures;

    /** @param array<string, mixed> $o @param array<string, mixed> $data */
    private function entry(array $o, array $data = []): TestResponse
    {
        return $o['client']->post('/financial/entries', $data + [
            'direction' => 'IN', 'description' => 'Lançamento', 'value' => '100', 'dueDate' => self::today(), 'counterpartId' => $o['contact']->id,
            'accountId' => $o['defaultAccount']['id'], 'categoryId' => self::cat($o, 'Honorários')['id'],
        ]);
    }

    public function test_a_recusa_diz_que_os_lancamentos_que_impedem_a_exclusao_ja_foram_excluidos(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $category = $c->post('/financial/categories', ['name' => 'Engano', 'color' => '#000000'])->json('id');
        $center = $c->post('/financial/cost-centers', ['name' => 'Engano'])->json('id');
        $account = $c->post('/financial/accounts', ['name' => 'Engano', 'kind' => 'OTHER'])->json('id');
        $id = $this->entry($o, ['categoryId' => $category, 'costCenterId' => $center, 'accountId' => $account])->assertStatus(201)->json('id');
        $paths = ["/financial/categories/$category" => 'Esta categoria', "/financial/cost-centers/$center" => 'Este centro de custo', "/financial/accounts/$account" => 'Esta conta'];
        foreach ($paths as $path => $what) {
            $c->del($path)->assertStatus(409)->assertJsonPath('error.message', "$what possui lançamentos e não pode ser ".(str_contains($what, 'centro') ? 'excluído. Você pode desativá-lo.' : 'excluída. Você pode desativá-la.'));
        }
        $c->del("/financial/entries/$id")->assertStatus(204);
        foreach ($paths as $path => $what) {
            $this->assertStringStartsWith("$what possui lançamentos já excluídos, que continuam no histórico, e não pode ser", $c->del($path)->assertStatus(409)->json('error.message'));
        }
    }

    public function test_ano_impossivel_e_recusado_nas_datas_do_financeiro(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $this->entry($o, ['dueDate' => '0026-12-10', 'settled' => true, 'settledAt' => '0026-12-10'])->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors', [['path' => 'dueDate', 'message' => 'Data inválida'], ['path' => 'settledAt', 'message' => 'Data inválida']]);
        $id = $this->entry($o)->assertStatus(201)->json('id');
        $c->post("/financial/entries/$id/settle", ['date' => '0026-12-10'])->assertStatus(422);
        $c->put("/financial/entries/$id", ['settled' => true, 'settledAt' => '0026-12-10'])->assertStatus(422);
        $c->post('/financial/accounts', ['name' => 'Conta', 'startDate' => '0026-12-10'])->assertStatus(422);
        $c->post('/financial/accounts', ['name' => 'Conta', 'startDate' => '1998-05-01'])->assertStatus(201);
    }

    public function test_excluir_conta_credenciada_tambem_desfaz_a_credencial_no_provedor(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $account = $c->post('/financial/accounts', ['name' => 'Cobranças', 'kind' => 'OTHER'])->json('id');
        FinancialAccount::admin()->where('id', $account)->update(['chargeProvider' => 'ASAAS', 'chargeEnabled' => true, 'chargeWebhookId' => 'wh_1']);
        $asaas = $this->mock(TenantAsaasService::class);
        $asaas->shouldReceive('disconnect')->once()->with($account);
        $id = $this->entry($o, ['accountId' => $account])->assertStatus(201)->json('id');
        $c->del("/financial/accounts/$account")->assertStatus(409);
        // A recusa não mexe na credencial: só a exclusão de fato chama o provedor (uma vez).
        Db::admin()->table('FinancialEntry')->where('id', $id)->delete();
        $c->del("/financial/accounts/$account")->assertStatus(204);
        $this->assertNull(FinancialAccount::admin()->find($account));
    }
}
