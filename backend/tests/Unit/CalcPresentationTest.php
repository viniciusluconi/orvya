<?php

namespace Tests\Unit;

use App\Core\Shared\Calc\Engine\CalcError;
use App\Core\Shared\Calc\Engine\Calculate;
use App\Core\Shared\Calc\Engine\InMemoryProvider;
use App\Core\Shared\Calc\Engine\Validate;
use App\Core\Shared\Calc\Engine\ValidationFailed;
use App\Core\Shared\Calc\Presentation\DateGenerator;
use App\Core\Shared\Calc\Presentation\Defaults;
use App\Core\Shared\Calc\Presentation\Format;
use App\Core\Shared\Calc\Presentation\Messages;
use App\Core\Shared\Calc\Presentation\Sheet;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Apresentação comparada com tests/fixtures/calc/presentation.json, gerado uma vez executando o TypeScript original
 * (buildSheet, errorMessage, warningMessage, format e date-generator) sobre os casos do golden.
 */
class CalcPresentationTest extends TestCase
{
    private static function fixture(string $name): array
    {
        return json_decode((string) file_get_contents(__DIR__.'/../fixtures/calc/'.$name), true, 512, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
    }

    public static function casesProvider(): iterable
    {
        $expected = self::fixture('presentation.json');
        foreach (self::fixture('golden.json')['cases'] as $i => $scenario) {
            yield $scenario['name'] => [$scenario, $expected['cases'][$i], $expected['computedAt']];
        }
    }

    private static function canon(mixed $v): mixed
    {
        if (is_array($v)) {
            if (! array_is_list($v)) {
                ksort($v);
            }

            return array_map(self::canon(...), $v);
        }

        return $v;
    }

    #[DataProvider('casesProvider')]
    public function test_planilha_e_mensagens(array $scenario, array $expected, string $computedAt): void
    {
        static $series = null;
        $series ??= self::fixture('series.json');
        try {
            $input = Validate::validateInput($scenario['input']);
            $result = Calculate::calculate($input, new InMemoryProvider($series));
        } catch (ValidationFailed $e) {
            $this->assertSame($expected['errors'], array_map(Messages::errorMessage(...), $e->errors));

            return;
        } catch (CalcError $e) {
            $this->assertSame($expected['errors'], [Messages::errorMessage($e)]);

            return;
        }
        $this->assertSame(self::canon($expected['sheet']), self::canon(Sheet::buildSheet($input, $result, $computedAt)));
        $this->assertSame($expected['warnings'], array_map(Messages::warningMessage(...), $result['warnings']));
        $this->assertSame($expected['interestHeader'], Messages::interestHeader($input['interest']));
        $this->assertSame($expected['interestColumn'], Messages::interestColumn($input['interest']));
    }

    public function test_formatos_e_mascaras(): void
    {
        $f = self::fixture('presentation.json')['format'];
        foreach ($f['money'] as [$x, $money, $brl, $pct]) {
            $this->assertSame([$money, $brl, $pct], [Format::formatMoney($x), Format::formatBRL($x), Format::formatPct($x)], $x);
        }
        foreach ($f['factor'] as [$x, $factor]) {
            $this->assertSame($factor, Format::formatFactor($x), $x);
        }
        $this->assertSame($f['date'], Format::formatDate('2026-01-09'));
        $this->assertSame($f['month'], [Format::formatMonth('2026-01-09'), Format::formatMonth('2026-01')]);
        foreach ($f['dateTime'] as [$x, $text]) {
            $this->assertSame($text, Format::formatDateTimeBR($x), $x);
        }
        foreach ($f['parseDate'] as [$x, $v]) {
            $this->assertSame($v, Format::parseDateBR($x), $x);
        }
        foreach ($f['parseNumber'] as [$x, $v]) {
            $this->assertSame($v, Format::parseNumberBR($x), $x);
        }
    }

    public function test_gerador_de_datas_e_entrada_padrao(): void
    {
        $data = self::fixture('presentation.json');
        foreach ($data['generated'] as $g) {
            $this->assertSame($g['dates'], DateGenerator::generateDates($g['start'], $g['count'], $g['periodicity']));
        }
        $this->assertSame(self::canon($data['defaultInput']), self::canon(Defaults::defaultInput('2026-10-01')));
    }
}
