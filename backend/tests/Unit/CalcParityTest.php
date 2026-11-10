<?php

namespace Tests\Unit;

use App\Core\Shared\Calc\Engine\CalcError;
use App\Core\Shared\Calc\Engine\Calculate;
use App\Core\Shared\Calc\Engine\Currency;
use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Shared\Calc\Engine\InMemoryProvider;
use App\Core\Shared\Calc\Engine\Validate;
use App\Core\Shared\Calc\Engine\ValidationFailed;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Porte de packages/shared/src/calc/engine/parity.test.ts: compara o motor PHP com tests/fixtures/calc/golden.json.
 * A comparação é estrita (`assertSame` depois de ordenar as chaves): "1.50" e "1.5" são resultados diferentes.
 */
class CalcParityTest extends TestCase
{
    private static function fixture(string $name): array
    {
        return json_decode((string) file_get_contents(__DIR__.'/../fixtures/calc/'.$name), true, 512, JSON_THROW_ON_ERROR | JSON_BIGINT_AS_STRING);
    }

    public static function casesProvider(): iterable
    {
        foreach (self::fixture('golden.json')['cases'] as $scenario) {
            yield $scenario['name'] => [$scenario];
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
    public function test_golden(array $scenario): void
    {
        static $series = null;
        $series ??= self::fixture('series.json');
        try {
            $result = Calculate::calculate(Validate::validateInput($scenario['input']), new InMemoryProvider($series));
        } catch (CalcError $e) {
            $this->assertArrayHasKey('error', $scenario, 'erro inesperado: '.$e->errorCode.' '.json_encode($e->details));
            $this->assertSame(self::canon($scenario['error']), self::canon(['code' => $e->errorCode, 'details' => $e->details]));

            return;
        } catch (ValidationFailed $e) {
            $this->assertArrayHasKey('error', $scenario, 'validação inesperada: '.json_encode(array_map(static fn ($x) => $x->toArray(), $e->errors)));
            $this->assertSame(self::canon($scenario['error']), self::canon(['errors' => array_map(static fn (CalcError $x) => ['code' => $x->errorCode, 'details' => $x->details], $e->errors)]));

            return;
        }
        $this->assertArrayNotHasKey('error', $scenario);
        $this->assertSame(self::canon($scenario['result']), self::canon($result));
    }

    public function test_conversao_do_cruzeiro_real_para_real(): void
    {
        $this->assertSame('2750', (string) Currency::currencyDivisor('1994-06-30', '1994-07-01'));
    }

    /** Oráculo gerado pelo decimal.js 10.6.0 com precision 40 e ROUND_HALF_EVEN (operações e arredondamentos usados pelo motor). */
    public function test_operacoes_decimais_contra_o_decimal_js(): void
    {
        $data = self::fixture('decimal-ops.json');
        $this->assertGreaterThan(3000, count($data['cases']));
        foreach ($data['cases'] as $i => $c) {
            $a = Dec::of($c['a']);
            $b = isset($c['b']) ? $c['b'] : null;
            $actual = match ($c['op']) {
                'pow' => $a->pow($b)->toFixed(),
                'mul' => $a->mul($b)->toFixed(),
                'add' => $a->add($b)->toFixed(),
                'sub' => $a->sub($b)->toFixed(),
                'div' => $a->div($b)->toFixed(),
                'halfEven2' => Dec::roundHalfEven($a, 2)->toFixed(),
                'halfUp2' => Dec::roundHalfUp($a, 2)->toFixed(),
                'halfEven4' => Dec::roundHalfEven($a, 4)->toFixed(),
                'halfUp4' => Dec::roundHalfUp($a, 4)->toFixed(),
                'halfEven6' => Dec::roundHalfEven($a, 6)->toFixed(),
                'halfUp6' => Dec::roundHalfUp($a, 6)->toFixed(),
                'halfEven8' => Dec::roundHalfEven($a, 8)->toFixed(),
                'halfUp8' => Dec::roundHalfUp($a, 8)->toFixed(),
                'sig15' => Dec::roundFactorDisplay($a)->toFixed(),
                'fixed2' => $a->toFixed(2),
                'fixed' => $a->toFixed(),
            };
            $this->assertSame($c['r'], $actual, "caso $i: {$c['op']}({$c['a']}, ".($b ?? '').')');
        }
    }
}
