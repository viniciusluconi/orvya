<?php

namespace Tests\Feature;

use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Planilha de Cobranças com rótulos em português e boletos do parcelamento inteiro. */
class CobrancaPlanilhaBoletosTest extends TestCase
{
    use CobrancaListaFixtures;

    /** 02-T2-34 */
    public function test_planilha_traz_a_situacao_da_nota_fiscal_em_portugues(): void
    {
        $t = $this->office('ASAAS', 'SIMULATED');
        $id = $this->charge($t)['id'];
        $t['client']->post("/financial/charges/$id/invoice", ['accountId' => $t['id'], 'serviceDescription' => 'Honorários', 'value' => '90.00', 'effectiveDate' => self::day(10), 'municipalServiceId' => '1', 'municipalServiceName' => 'Advocacia', 'taxes' => ['iss' => 5]])->assertSuccessful();
        $row = $this->list($t)['items'][0];
        $this->assertNotNull($row['invoice']);
        $this->assertSame('Agendada', $this->sheet($t)[0]['Nota fiscal']);
    }

    /** 02-T2-16: o parcelamento do Asaas abre em todas as parcelas em aberto, como o carnê da Efí. */
    public function test_boletos_do_parcelamento_trazem_todas_as_parcelas(): void
    {
        $t = $this->office('ASAAS', 'SIMULATED');
        $sent = null;
        Http::fake(['*/v1/pdf/boletos' => function (Request $r) use (&$sent) {
            $sent = $r['items'];

            return Http::response(['pdfBase64' => base64_encode('%PDF-1.4'), 'failed' => []]);
        }]);
        $first = $this->charge($t, ['installmentCount' => 3, 'value' => '90.00']);
        $this->charge($t);
        $t['client']->get('/financial/charges/boletos?'.http_build_query(['accountId' => $t['id'], 'ids' => "carnet:{$first['installment']}"]))->assertStatus(200);
        $this->assertCount(3, $sent);
        $this->assertSame($first['id'], $sent[0]['id']);
        $this->assertSame([self::day(5)], array_values(array_unique(array_slice(array_column(array_column(array_column($sent, 'simulated'), 'payment'), 'dueDate'), 0, 1))));
        $none = $t['client']->get('/financial/charges/boletos?'.http_build_query(['accountId' => $t['id'], 'ids' => 'carnet:outro']));
        $none->assertStatus(422)->assertJsonPath('error.code', 'BOLETO_UNAVAILABLE');
    }
}
