<?php

namespace Tests\Feature\Revisao;

use App\Core\Shared\Money;
use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Modules\Coupons\Schemas as CouponSchemas;
use Tests\Feature\FinancialFixtures;
use Tests\TestCase;

/** REV-002, REV-006 e REV-014 da revisão funcional (docs/historico/portabilidade/REVISAO_FUNCIONAL.md). */
class DatasDinheiroTest extends TestCase
{
    use FinancialFixtures;

    /** Valores de referência gerados com `x.toFixed(2)` e `x.toFixed(0)` no Node 22. */
    private const TO_FIXED = [
        [1.005, '1.00', '1'], [2.675, '2.67', '3'], [1.015, '1.01', '1'], [0.285, '0.28', '0'], [1.255, '1.25', '1'],
        [0.125, '0.13', '0'], [0.5, '0.50', '1'], [1.5, '1.50', '2'], [2.5, '2.50', '3'], [-2.5, '-2.50', '-3'],
        [-1.005, '-1.00', '-1'], [-0.001, '-0.00', '-0'], [0, '0.00', '0'], [99999999999.995, '99999999999.99', '100000000000'],
        [123456.785, '123456.79', '123457'], [0.045, '0.04', '0'], [9.594999999999999, '9.59', '10'],
        [1e20, '100000000000000000000.00', '100000000000000000000'], [5e-7, '0.00', '0'], [1234.5678, '1234.57', '1235'],
        [999999999999.99, '999999999999.99', '1000000000000'],
    ];

    public function test_rev006_tofixed_igual_ao_javascript(): void
    {
        foreach (self::TO_FIXED as [$x, $two, $zero]) {
            $this->assertSame($two, Js::toFixed($x, 2), "toFixed(2) de $x");
            $this->assertSame($zero, Js::toFixed($x, 0), "toFixed(0) de $x");
        }
        $this->assertSame('1e+21', Js::toFixed(1e21));
        $this->assertSame('-1e+21', Js::toFixed(-1e21));
        $this->assertSame('1.5e+300', Js::toFixed(1.5e300));
    }

    public function test_rev006_dinheiro_numerico_arredonda_como_o_original_e_1e21_e_recusado(): void
    {
        $this->assertSame('1.00', Common::money()->parse(1.005));
        $this->assertSame('2.67', Common::money()->parse(2.675));
        $this->assertFalse(Common::money()->safeParse(1e21)['success']);
        $this->assertSame('1234.57', Money::parseBRL('1.234,567'));
    }

    public function test_rev006_lancamento_com_valor_numerico_grava_o_mesmo_valor_do_original(): void
    {
        $o = $this->office();
        $payload = ['direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => self::today(), 'counterpartId' => $o['contact']->id, 'description' => 'REV valor', 'categoryId' => self::cat($o, 'Rendimentos financeiros')['id'], 'accountId' => $o['defaultAccount']['id']];
        $ok = $o['client']->post('/financial/entries', $payload + ['value' => 1.005]);
        $ok->assertStatus(201);
        $this->assertSame('1', $ok->json('value'));

        $huge = $o['client']->post('/financial/entries', $payload + ['value' => 1e21]);
        $huge->assertStatus(422);
        $this->assertSame('value', $huge->json('error.details.fieldErrors.0.path'));
    }

    /** REV-014: valor acima de numeric(14,2) era aceito e estourava o banco (500). */
    public function test_rev014_valor_acima_da_coluna_e_recusado_na_validacao(): void
    {
        $this->assertTrue(Common::money()->safeParse('999999999999.99')['success']);
        $this->assertFalse(Common::money()->safeParse('1000000000000')['success']);
        $this->assertFalse(Common::money()->safeParse(1e12)['success']);
    }

    public function test_rev002_date_reproduz_new_date_do_v8(): void
    {
        $this->assertNull(Js::date('abc'));
        $this->assertNull(Js::date(' x '));
        $this->assertNull(Js::date('2026-13-45T10:00:00Z'));
        $this->assertNull(Js::date('2026-03-10T10:00:60Z'));
        $this->assertSame('2026-03-02T00:00:00.000Z', Js::date('2026-02-30')->format('Y-m-d\TH:i:s.v\Z'));
        $this->assertSame('2026-03-10T13:00:00.000Z', Js::date('2026-03-10T10:00:00-03:00')->format('Y-m-d\TH:i:s.v\Z'));
        $this->assertSame('2026-03-11T00:00:00.000Z', Js::date('2026-03-10T24:00:00Z')->format('Y-m-d\TH:i:s.v\Z'));
    }

    /** REV-002: data inválida em atividade respondia 500 (Carbon::parse no superRefine). */
    public function test_rev002_atividade_com_data_invalida_responde_422(): void
    {
        ['client' => $c, 'user' => $u] = $this->createTenantWithOwner();
        foreach ([['abc', '2026-03-10T11:00:00-03:00', 'startAt'], ['2026-03-10T10:00:00Z', 'amanha', 'endAt'], ['2026-03-10T09:00:00Z', '2026-13-45T10:00:00Z', 'endAt']] as [$start, $end, $field]) {
            $r = $c->post('/activities', ['type' => 'EVENT', 'title' => 'REV data', 'startAt' => $start, 'endAt' => $end, 'responsibleId' => $u->id]);
            $r->assertStatus(422);
            $paths = array_column($r->json('error.details.fieldErrors'), 'path');
            $this->assertContains($field, $paths);
            $this->assertNotContains('O término deve ser após o início', array_column($r->json('error.details.fieldErrors'), 'message'));
        }
    }

    /** REV-002 (cupons): o mesmo padrão em validFrom/validUntil. */
    public function test_rev002_cupom_com_data_invalida_nao_estoura(): void
    {
        $base = ['code' => 'REV'.strtoupper(self::uid()), 'name' => 'REV', 'discountType' => 'PERCENT', 'discountValue' => 10];
        $r = CouponSchemas::couponCreate()->safeParse($base + ['validFrom' => 'abc', 'validUntil' => '2026-12-01']);
        $this->assertFalse($r['success']);
        $messages = array_column($r['error']->fieldErrors(), 'message');
        $this->assertNotContains('O fim da validade deve ser posterior ao início.', $messages);
    }
}
