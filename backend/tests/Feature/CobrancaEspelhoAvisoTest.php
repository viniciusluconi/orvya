<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficePolicy;
use Tests\TestCase;

/** 02-1b-14: quem lê as cobranças fora da lista (Assistente e Relatórios) também sabe que elas podem estar desatualizadas. */
class CobrancaEspelhoAvisoTest extends TestCase
{
    use CobrancaListaFixtures;

    /** Uma cobrança sincronizada, outra emitida depois e a Efí fora do ar. */
    private function outdated(): array
    {
        $t = $this->office();
        $this->charge($t);
        $this->list($t);
        $this->charge($t);
        $this->efi->failNext['/v1/charges'] = ['status' => 429];

        return $t;
    }

    public function test_assistente_avisa_que_as_cobrancas_nao_estao_sincronizadas_e_desde_quando_existem(): void
    {
        $t = $this->outdated();
        $this->setPlanFunctions($t['tenant']->id, []);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
        $this->beforeApplicationDestroyed(static fn () => app(SettingsService::class)->remove(OfficePolicy::KEY));
        $this->createSuperAdmin()['client']->put('/superadmin/captain/offices/policy', ['enabled' => true])->assertOk();
        $this->app->instance(OfficeLlm::class, $llm = new FakeOfficeLlm);
        $ask = function (array $tools) use ($llm, $t): array {
            $from = count($llm->toolResults);
            $llm->script = [['tools' => $tools, 'text' => 'ok']];
            $t['client']->post('/captain/copilot', ['message' => 'Consulte'])->assertOk();

            return array_column(array_slice($llm->toolResults, $from), 'result');
        };
        $tools = [['resumo_cobrancas', ['conta' => $t['id']]], ['buscar_cobrancas', ['conta' => $t['id']]], ['cobrancas_do_contato', ['contatoId' => $t['contact']->id]]];
        foreach ($ask($tools) as $r) {
            $this->assertStringContainsString('sem as últimas mudanças do provedor', $r['aviso'] ?? json_encode($r));
        }
        $t['client']->post('/financial/charges/sync', ['accountId' => $t['id']])->assertStatus(200);
        foreach ($ask($tools) as $r) {
            $this->assertStringNotContainsString('sem as últimas mudanças', $r['aviso'] ?? '');
            $this->assertStringContainsString(substr($this->list($t)['mirror']['from'], 0, 4), $r['aviso'] ?? json_encode($r));
        }
        [$period] = $ask([['buscar_cobrancas', ['conta' => $t['id'], 'de' => self::day(0)]]]);
        $this->assertArrayNotHasKey('aviso', $period);
        $this->assertSame([2, 2, '180.00'], [$period['total'], $period['cobrancas'], $period['valorTotal']]);

        // Além dos 5 anos: o período pedido diz o que ficou de fora e "todo o período" não promete trazer as anteriores.
        [$old, $all] = $ask([['buscar_cobrancas', ['conta' => $t['id'], 'de' => self::day(-2600)]], ['resumo_cobrancas', ['conta' => $t['id']]]]);
        $this->assertStringContainsString('só as dos últimos 5 anos', $old['aviso'] ?? json_encode($old));
        $this->assertStringContainsString('só as dos últimos 5 anos', $all['aviso'] ?? json_encode($all));
        $this->assertStringNotContainsString('busque com a data inicial', $all['aviso']);
    }

    public function test_relatorio_de_cobrancas_diz_se_a_conta_nao_sincronizou(): void
    {
        $t = $this->outdated();
        $r = $t['client']->get('/reports/charges/count?'.http_build_query(['filters' => json_encode(['accountId' => $t['id']])]))->assertStatus(200);
        $this->assertSame([1, 'UNAVAILABLE'], [$r->json('count'), $r->json('mirror.problem')]);
    }
}
