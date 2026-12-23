<?php

namespace Tests\Unit;

use App\Core\Shared\Calc\Engine\Calculate;
use App\Core\Shared\Calc\Engine\InMemoryProvider;
use App\Core\Shared\Calc\Engine\Validate;
use App\Core\Shared\Calc\Presentation\Defaults;
use App\Core\Shared\Calc\Presentation\Messages;
use App\Core\Shared\Calc\Presentation\Sheet;
use PHPUnit\Framework\TestCase;

/** Atualização de débitos: o que a planilha (tela da memória e PDF) diz a quem confere a conta. */
class Lote03DebitosTest extends TestCase
{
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

    public function test_a_planilha_diz_como_a_poupanca_conta_os_meses(): void
    {
        $this->assertSame('Juros de mora: juros da poupança (sem TR), uma taxa mensal a cada virada de mês', Messages::interestHeader(['kind' => 'SAVINGS']));
    }
}
