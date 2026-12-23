<?php

namespace Tests\Feature;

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
}
