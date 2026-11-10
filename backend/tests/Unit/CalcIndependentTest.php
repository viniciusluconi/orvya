<?php

namespace Tests\Unit;

use App\Core\Shared\Calc\Engine\CalcError;
use App\Core\Shared\Calc\Engine\Calculate;
use App\Core\Shared\Calc\Engine\InMemoryProvider;
use App\Core\Shared\Calc\Engine\Validate;
use App\Core\Shared\Calc\Engine\ValidationFailed;
use App\Core\Shared\Calc\Presentation\Defaults;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Porte de independent.test.ts: oráculo com inteiros de precisão arbitrária (bcmath em escala 0), sem o Dec do motor nem as fixtures.
 */
class CalcIndependentTest extends TestCase
{
    private static function halfEven(string $n, string $d): string
    {
        $negative = $n[0] === '-';
        if ($negative) {
            $n = substr($n, 1);
        }
        $q = bcdiv($n, $d, 0);
        $r = bcmod($n, $d, 0);
        $twice = bcmul($r, '2', 0);
        $cmp = bccomp($twice, $d, 0);
        if ($cmp > 0 || ($cmp === 0 && bcmod($q, '2', 0) === '1')) {
            $q = bcadd($q, '1', 0);
        }

        return $negative && $q !== '0' ? '-'.$q : $q;
    }

    private static function money(string $c): string
    {
        $negative = $c[0] === '-';
        $abs = $negative ? substr($c, 1) : $c;
        $whole = bcdiv($abs, '100', 0);
        $cents = str_pad(bcmod($abs, '100', 0), 2, '0', STR_PAD_LEFT);

        return ($negative ? '-' : '').$whole.'.'.$cents;
    }

    private static function item(string $value, string $date = '2024-01-01', int $seq = 1): array
    {
        return ['seq' => $seq, 'value' => $value, 'date' => $date, 'description' => '', 'interestFrom' => null, 'kind' => 'DEBIT'];
    }

    private static function input(array $overrides = []): array
    {
        return array_replace(Defaults::defaultInput('2024-03-01'), ['index' => 'NONE', 'interest' => ['kind' => 'NONE'], 'items' => [self::item('1000.00')]], $overrides);
    }

    private static function empty(): InMemoryProvider
    {
        return new InMemoryProvider([]);
    }

    private static function monthly(array $values): InMemoryProvider
    {
        return new InMemoryProvider(['IPCA' => ['periodicity' => 'MONTHLY', 'firstDate' => '2024-01-01', 'coveredThrough' => '2024-02-29', 'values' => $values]]);
    }

    public static function valuesProvider(): array
    {
        return [['0.01'], ['0.05'], ['1.25'], ['999999999999.99'], ['-1234.56']];
    }

    #[DataProvider('valuesProvider')]
    public function test_compoe_percentuais_mensais_exatos(string $value): void
    {
        $cents = str_replace('.', '', $value);
        // 1,25% e -0,40%: 10125/10000 × 9960/10000.
        $result = Calculate::calculate(self::input(['index' => 'IPCA', 'deflate' => true, 'items' => [self::item($value)]]), self::monthly(['2024-01' => '1.25', '2024-02' => '-0.40']));
        $expected = self::money(self::halfEven(bcmul(bcmul($cents, '10125', 0), '9960', 0), bcpow('10000', '2', 0)));
        $this->assertSame($expected, $result['summary']['grandTotalDisplay']);
    }

    public static function bankerProvider(): array
    {
        return [['1.00', '1.00'], ['3.00', '3.02'], ['-1.00', '-1.00'], ['-3.00', '-3.02']];
    }

    #[DataProvider('bankerProvider')]
    public function test_arredondamento_bancario_em_meio_centavo(string $value, string $expected): void
    {
        $result = Calculate::calculate(self::input(['updateDate' => '2024-02-01', 'index' => 'IPCA', 'items' => [self::item($value)]]), self::monthly(['2024-01' => '0.5', '2024-02' => '0']));
        $this->assertSame($expected, $result['summary']['grandTotalDisplay']);
    }

    public function test_conta_dias_com_data_final_exclusiva_e_pro_rata_por_30(): void
    {
        $result = Calculate::calculate(self::input(['items' => [self::item('1000', '2024-02-01')], 'interest' => ['kind' => 'COUNTING', 'ratePct' => '1', 'period' => 'MONTH', 'compound' => false, 'proRata' => true]]), self::empty());
        $this->assertSame(29, $result['items'][0]['interestDays']);
        $this->assertSame(self::money(self::halfEven(bcmul('100000', '29', 0), bcmul('100', '30', 0))), $result['items'][0]['interest']);
        $this->assertSame('1009.67', $result['summary']['grandTotalDisplay']);
    }

    public function test_pagamento_parcial_tem_janela_propria_e_nao_recebe_multa(): void
    {
        $result = Calculate::calculate(self::input(['items' => [self::item('1000'), self::item('-400', '2024-02-01', 2)], 'interest' => ['kind' => 'COUNTING', 'ratePct' => '1', 'period' => 'MONTH', 'compound' => false, 'proRata' => false], 'penalty' => ['percent' => '2', 'onInterest' => false, 'onFutureInstallments' => false]]), self::empty());
        // 1000 + 20 + 20 - 400 - 4 = 636.
        $this->assertSame([['20.00', '20.00'], ['-4.00', '0.00']], array_map(static fn ($x) => [$x['interest'], $x['penaltyDisplay']], $result['items']));
        $this->assertSame('636.00', $result['summary']['grandTotalDisplay']);
    }

    public static function deflateProvider(): array
    {
        return [[true, '989.80'], [false, '1000.00']];
    }

    #[DataProvider('deflateProvider')]
    public function test_piso_de_deflacao_aplicado_ao_fator_acumulado(bool $deflate, string $expected): void
    {
        $result = Calculate::calculate(self::input(['index' => 'IPCA', 'deflate' => $deflate]), self::monthly(['2024-01' => '-2', '2024-02' => '1']));
        $this->assertSame($expected, $result['summary']['grandTotalDisplay']);
    }

    public function test_falha_em_mes_faltando_mesmo_com_cobertura_declarada(): void
    {
        try {
            Calculate::calculate(self::input(['index' => 'IPCA']), self::monthly(['2024-02' => '1']));
            $this->fail('deveria falhar');
        } catch (CalcError $e) {
            $this->assertSame('INDEX_GAP', $e->errorCode);
        }
    }

    public function test_recusa_datas_civis_impossiveis(): void
    {
        try {
            Validate::validateInput(self::input(['items' => [self::item('100', '2023-02-29')]]));
            $this->fail('deveria recusar 2023-02-29');
        } catch (ValidationFailed $e) {
            $this->assertSame('INVALID_ITEM_DATE', $e->errors[0]->errorCode);
        }
        $this->assertSame('2024-02-29', Validate::validateInput(self::input(['items' => [self::item('100', '2024-02-29')]]))['items'][0]['date']);
    }

    public function test_corta_6_e_12_por_cento_exatamente_na_transicao(): void
    {
        $result = Calculate::calculate(self::input(['updateDate' => '2024-03-01', 'items' => [self::item('36500', '2024-02-28')], 'interest' => ['kind' => 'LEGAL_RATE_12_6', 'cutover12Date' => '2024-02-29', 'legalRateStartDate' => '2024-08-30']]), new InMemoryProvider(['TAXA_LEGAL' => ['periodicity' => 'MONTHLY', 'firstDate' => '2024-08-30', 'coveredThrough' => '2024-08-30', 'values' => []]]));
        // Um dia a 6%/365 e outro a 12%/365; o fator é arredondado em 8 casas por contrato.
        $factorExcess = self::halfEven(bcmul('18', '100000000', 0), bcmul('100', '365', 0));
        $this->assertSame(self::money(self::halfEven(bcmul('3650000', $factorExcess, 0), '100000000')), $result['items'][0]['interest']);
    }
}
