<?php

namespace Tests\Unit;

use App\Core\Shared\Calc\Engine\Calculate;
use App\Core\Shared\Calc\Engine\Currency;
use App\Core\Shared\Calc\Engine\InMemoryProvider;
use App\Core\Shared\Calc\Engine\Validate;
use App\Core\Shared\Calc\Presentation\Defaults;
use App\Core\Shared\Calc\Presentation\Messages;
use App\Core\Shared\Calc\Presentation\Sheet;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** Atualização de débitos: o que a planilha (tela da memória e PDF) diz a quem confere a conta. */
class Lote03DebitosTest extends TestCase
{
    private const OLD_CURRENCY = 'Valores originais anteriores a 01/07/1994 estão na moeda da época e não são somados; os corrigidos já estão convertidos para real.';

    private static function item(string $value, ?string $date = '2026-01-01', array $extra = []): array
    {
        return $extra + ['value' => $value, 'date' => $date, 'description' => '', 'interestFrom' => null, 'kind' => 'DEBIT'];
    }

    private static function series(): InMemoryProvider
    {
        $months = [];
        for ($c = 1990 * 12; $c < 2027 * 12; $c++) {
            $months[sprintf('%04d-%02d', intdiv($c, 12), $c % 12 + 1)] = '0';
        }

        return new InMemoryProvider([
            'IPCA' => ['periodicity' => 'MONTHLY', 'firstDate' => '1990-01-01', 'coveredThrough' => '2026-12-31', 'values' => $months],
            'SELIC_DIARIA' => ['periodicity' => 'DAILY', 'firstDate' => '2026-01-01', 'coveredThrough' => '2026-12-31', 'values' => ['2026-02-02' => '0.05']],
        ]);
    }

    /** @return array{0: array<string, mixed>, 1: array<string, mixed>} resultado do motor e planilha */
    private static function sheet(array $input): array
    {
        $input = Validate::validateInput(array_replace(Defaults::defaultInput('2026-10-01'), ['index' => 'NONE', 'interest' => ['kind' => 'NONE']], $input));
        $result = Calculate::calculate($input, self::series());

        return [$result, Sheet::buildSheet($input, $result, '2026-10-01T12:00:00.000Z')];
    }

    public function test_a_planilha_avisa_da_selic_somada_ao_indice(): void
    {
        [, $sheet] = self::sheet(['index' => 'IPCA', 'interest' => ['kind' => 'SELIC_DAILY'], 'items' => [self::item('1000.00')]]);
        $this->assertContains('A SELIC já inclui atualização monetária; verifique se a correção pelo índice deve ser mantida.', $sheet['notes']);
    }

    public function test_a_planilha_avisa_da_parcela_sem_data_e_dos_juros_zerados(): void
    {
        $interest = ['kind' => 'COUNTING', 'ratePct' => '1', 'period' => 'MONTH', 'compound' => false, 'proRata' => true];
        [, $sheet] = self::sheet(['interest' => $interest, 'items' => [
            self::item('1000.00'),
            self::item('500.00', null),
            self::item('300.00', '2026-01-01', ['interestFrom' => '2026-10-01']),
        ]]);
        $this->assertContains('Parcela 2 tem valor, mas não tem data, e foi ignorada.', $sheet['notes']);
        $this->assertContains('Parcela 3: os juros começam na data de atualização ou depois dela e ficaram zerados.', $sheet['notes']);
    }

    public function test_avisos_iguais_saem_juntos_com_as_parcelas_em_intervalo(): void
    {
        $interest = ['kind' => 'COUNTING', 'ratePct' => '1', 'period' => 'MONTH', 'compound' => false, 'proRata' => true];
        $late = static fn () => self::item('300.00', '2026-01-01', ['interestFrom' => '2026-10-01']);
        [, $sheet] = self::sheet(['interest' => $interest, 'items' => [
            $late(), $late(), $late(), $late(), self::item('10.00', null), self::item('10.00', null), self::item('10.00', '2026-01-01'), $late(),
        ]]);
        $this->assertContains('Parcelas 1 a 4 e 8: os juros começam na data de atualização ou depois dela e ficaram zerados.', $sheet['notes']);
        $this->assertContains('Parcelas 5 e 6 têm valor, mas não têm data, e foram ignoradas.', $sheet['notes']);
        $this->assertCount(3, $sheet['notes']);
    }

    public function test_parcela_futura_continua_com_uma_nota_so(): void
    {
        [$result, $sheet] = self::sheet(['items' => [self::item('1000.00'), self::item('1000.00', '2026-12-01')]]);
        $this->assertSame([['code' => 'FUTURE_ITEMS']], $result['warnings']);
        $this->assertCount(2, $sheet['notes']);
        $this->assertStringStartsWith('(*) Parcela com vencimento posterior', $sheet['notes'][0]);
    }

    public function test_valor_anterior_ao_real_sai_na_moeda_da_epoca_e_sem_soma(): void
    {
        [$result, $sheet] = self::sheet(['index' => 'IPCA', 'items' => [
            self::item('100000.00', '1993-09-01'),
            self::item('1000.00'),
            self::item('5000.00', '1990-01-10', ['kind' => 'COST', 'description' => 'Guia']),
        ]]);
        $this->assertSame('36.36', $result['items'][0]['updatedValue']);
        $this->assertSame(['CR$ 100.000,00', '1.000,00'], array_map(static fn (array $r) => $r['cells']['value'], $sheet['rows']));
        $this->assertSame('—', $sheet['totals']['value']);
        $this->assertSame('1.036,36', $sheet['totals']['updatedValue']);
        $this->assertSame('CR$ 100.000,00', $sheet['vertical'][0]['lines'][0]['value']);
        $this->assertContains('10/01/1990 – Guia – valor original NCz$ 5.000,00', array_column($sheet['summary'], 'label'));
        $this->assertContains(self::OLD_CURRENCY, $sheet['notes']);
    }

    public function test_so_custas_antigas_mantem_a_soma_das_parcelas_em_reais(): void
    {
        [, $sheet] = self::sheet(['index' => 'IPCA', 'items' => [self::item('1000.00'), self::item('5000.00', '1990-01-10', ['kind' => 'COST'])]]);
        $this->assertSame('1.000,00', $sheet['totals']['value']);
        $this->assertContains(self::OLD_CURRENCY, $sheet['notes']);
    }

    public function test_atualizacao_ate_data_anterior_ao_real_sai_na_moeda_dessa_data(): void
    {
        $input = [
            'updateDate' => '1994-03-01', 'index' => 'IPCA', 'freeField' => ['description' => 'Desconto', 'value' => '-500.00'],
            'attorneyFee' => ['type' => 'FIXED', 'value' => '200.00', 'onPenalty' => true],
        ];
        [$result, $sheet] = self::sheet($input + ['items' => [self::item('100000.00', '1993-09-01'), self::item('5000000.00', '1993-07-01')]]);
        $this->assertSame(['100000.00', '5000.00'], array_column($result['items'], 'updatedValue'));
        $this->assertSame('CR$ 104.700,00', end($sheet['summary'])['value']);
        $this->assertSame(['Cr$ 5.000.000,00', 'CR$ 5.000,00', 'CR$ 5.000,00'], array_column($sheet['vertical'][1]['lines'], 'value'));
        $this->assertContains('Honorários: valor fixo de CR$ 200,00', $sheet['headerLines']);
        $this->assertStringNotContainsString('R$', str_replace('CR$', '', json_encode($sheet, JSON_THROW_ON_ERROR)));
        $this->assertSame('Valores originais anteriores a 01/07/1994 estão na moeda da época e não são somados; os corrigidos estão em CR$, sem conversão para real.', $sheet['notes'][0]);
        // A partir do primeiro dia do Real, tudo sai convertido.
        [, $sheet] = self::sheet(['updateDate' => '1994-07-01'] + $input + ['items' => [self::item('2750000.00', '1993-09-01')]]);
        $this->assertSame('R$ 700,00', end($sheet['summary'])['value']);
        $this->assertContains(self::OLD_CURRENCY, $sheet['notes']);
    }

    public function test_em_reais_a_planilha_nao_fala_de_moeda_antiga(): void
    {
        [, $sheet] = self::sheet(['index' => 'IPCA', 'items' => [self::item('1000.00', '1994-07-01')]]);
        $this->assertSame('1.000,00', $sheet['totals']['value']);
        $this->assertCount(1, $sheet['notes']);
    }

    #[DataProvider('moedasProvider')]
    public function test_moeda_vigente_na_data(string $date, string $symbol): void
    {
        $this->assertSame($symbol, Currency::currencySymbol($date));
    }

    public static function moedasProvider(): array
    {
        return [
            ['1942-10-31', 'Rs'], ['1942-11-01', 'Cr$'], ['1967-02-12', 'Cr$'], ['1967-02-13', 'NCr$'], ['1970-05-14', 'NCr$'],
            ['1970-05-15', 'Cr$'], ['1986-02-27', 'Cr$'], ['1986-02-28', 'Cz$'], ['1989-01-15', 'Cz$'], ['1989-01-16', 'NCz$'],
            ['1990-03-15', 'NCz$'], ['1990-03-16', 'Cr$'], ['1993-07-31', 'Cr$'], ['1993-08-01', 'CR$'], ['1994-06-30', 'CR$'],
            ['1994-07-01', 'R$'], ['2026-10-01', 'R$'],
        ];
    }

    public function test_pagamento_maior_que_a_divida_nao_gera_honorarios_nem_encargos_do_art_523(): void
    {
        $fee = ['type' => 'PERCENT', 'value' => '10', 'onPenalty' => true];
        $items = [self::item('1000.00'), self::item('-3000.00')];
        [$result] = self::sheet(['article523' => 'FINE_AND_FEES', 'attorneyFee' => $fee, 'items' => $items]);
        $this->assertSame(
            ['-2000.00', '0.00', '0.00', '0.00', '-2000.00'],
            [$result['summary']['subtotalDisplay'], $result['summary']['attorneyFee'], $result['summary']['art523Fine'], $result['summary']['art523Fees'], $result['summary']['grandTotalDisplay']],
        );
        // Honorários sem a multa na base: o subtotal ainda é positivo, mas a base (principal e juros) não.
        [$result] = self::sheet(['attorneyFee' => ['onPenalty' => false] + $fee, 'penalty' => ['percent' => '50', 'onInterest' => false, 'onFutureInstallments' => false], 'items' => [self::item('1000.00'), self::item('-1200.00')]]);
        $this->assertSame(['300.00', '0.00'], [$result['summary']['subtotalDisplay'], $result['summary']['attorneyFee']]);
        // Com saldo a receber, nada muda: 700 + 70 de honorários, e 77 + 77 do art. 523.
        [$result] = self::sheet(['article523' => 'FINE_AND_FEES', 'attorneyFee' => $fee, 'items' => [self::item('1000.00'), self::item('-300.00')]]);
        $this->assertSame('924.00', $result['summary']['grandTotalDisplay']);
    }

    public function test_a_planilha_diz_como_a_poupanca_conta_os_meses(): void
    {
        $this->assertSame('Juros de mora: juros da poupança (sem TR), uma taxa mensal a cada virada de mês (início nos dias 29 a 31 conta do dia 1º do mês seguinte)', Messages::interestHeader(['kind' => 'SAVINGS']));
    }

    public function test_o_art_389_aponta_para_o_ipca(): void
    {
        $this->assertStringContainsString('art. 389, parágrafo único, do Código Civil prevê o IPCA (IBGE)', Messages::UI_TEXT['indexHelp']);
    }
}
