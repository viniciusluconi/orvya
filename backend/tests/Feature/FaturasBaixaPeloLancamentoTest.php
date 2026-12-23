<?php

namespace Tests\Feature;

use App\Models\FinancialEntry;
use Tests\TestCase;

/** Baixa do lançamento de uma fatura cuja conta perdeu o provedor que emitiu a cobrança. */
class FaturasBaixaPeloLancamentoTest extends TestCase
{
    use FaturasFixtures;

    public function test_lancamento_de_fatura_com_conta_descredenciada_aceita_a_baixa(): void
    {
        $settle = [
            'settle' => fn (array $s, string $url) => $s['client']->post("$url/settle", ['date' => self::today()]),
            'edição' => fn (array $s, string $url) => $s['client']->put($url, ['settled' => true, 'settledAt' => self::today()]),
        ];
        foreach ($settle as $via => $run) {
            $s = $this->officeWithBill();
            $this->issueCharge($s);
            $url = "/financial/entries/{$s['bill']['entryId']}";
            // Com a credencial, a cobrança em aberto ainda se cancela por aqui: a baixa espera isso.
            $this->assertSame(409, $run($s, $url)->getStatusCode(), $via);
            $this->assertSame('OPEN', $this->billOf($s)->status, $via);
            $s['client']->del("/financial/accounts/{$s['defaultAccount']['id']}/asaas")->assertSuccessful();
            $r = $run($s, $url);
            $this->assertSame([200, true], [$r->getStatusCode(), $r->json('settled')], $via.': '.$r->getContent());
            $this->assertSame(['PAID', 'PENDING'], [$this->billOf($s)->status, $this->billOf($s)->chargeStatus], $via);
            $this->assertTrue(FinancialEntry::admin()->find($s['bill']['entryId'])->settled, $via);
        }
    }
}
