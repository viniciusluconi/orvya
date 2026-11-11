<?php

namespace App\Core\Shared\Calc\Engine;

use DivisionByZeroError;
use InvalidArgumentException;

/**
 * Decimal exato do motor de cálculo (engine/decimal.ts), sobre bcmath.
 *
 * Reproduz o `decimal.js` configurado com `precision: 40` e `ROUND_HALF_EVEN`:
 * - o construtor não arredonda;
 * - `add`, `sub`, `mul` e `div` arredondam o resultado exato para 40 dígitos significativos (meio para o par);
 * - `pow` com expoente inteiro repete o `intPow` do decimal.js (quadrados sucessivos truncados em 10 palavras de 7 dígitos);
 *   com expoente fracionário calcula exp(y·ln x) com folga e arredonda para 40 dígitos, que é o resultado
 *   corretamente arredondado devolvido pelo decimal.js;
 * - `toFixed()` devolve o valor em notação comum, sem zeros à direita; `toFixed(dp)` arredonda (meio para o par) e completa as casas.
 *
 * O valor fica em texto canônico: sem zeros sobrando, sem expoente e sem "-0".
 */
final class Dec
{
    public const PRECISION = 40;

    public const ROUND_UP = 0;

    public const ROUND_DOWN = 1;

    public const ROUND_HALF_UP = 4;

    public const ROUND_HALF_EVEN = 6;

    /** Dígitos por palavra do decimal.js (LOG_BASE). */
    private const LOG_BASE = 7;

    private const MAX_SAFE_INTEGER = '9007199254740991';

    /** Casas de trabalho de ln/exp (bem acima dos 40 dígitos pedidos). */
    private const WORK_SCALE = 130;

    private static ?self $zero = null;

    private static ?self $one = null;

    /** `$negZero`: valor criado a partir de "-0": só muda `isNeg()`, como no decimal.js. */
    private function __construct(private readonly string $v, private readonly bool $negZero = false) {}

    /** `D(v)`: texto decimal (aceita expoente) ou inteiro. Não arredonda. */
    public static function of(self|string|int $v): self
    {
        if ($v instanceof self) {
            return $v;
        }
        if (is_int($v)) {
            return new self((string) $v);
        }
        if (! preg_match('/^([+-]?)(\d+\.?\d*|\.\d+)(?:[eE]([+-]?\d+))?$/D', $v, $m)) {
            throw new InvalidArgumentException("[DecimalError] Invalid argument: $v");
        }
        $neg = $m[1] === '-';
        $dot = strpos($m[2], '.');
        $int = $dot === false ? $m[2] : substr($m[2], 0, $dot);
        $frac = $dot === false ? '' : substr($m[2], $dot + 1);
        $exp = isset($m[3]) && $m[3] !== '' ? (int) $m[3] : 0;
        $canon = self::build($neg, $int.$frac, strlen($frac) - $exp);

        return new self($canon, $neg && $canon === '0');
    }

    public static function zero(): self
    {
        return self::$zero ??= new self('0');
    }

    public static function one(): self
    {
        return self::$one ??= new self('1');
    }

    // ---------- Representação ----------

    /** @return array{0: bool, 1: string, 2: int} sinal, coeficiente inteiro sem zeros à esquerda e casas decimais */
    private static function parts(string $s): array
    {
        $neg = $s !== '' && $s[0] === '-';
        if ($neg) {
            $s = substr($s, 1);
        }
        $dot = strpos($s, '.');
        if ($dot === false) {
            $coef = ltrim($s, '0');

            return [$neg, $coef === '' ? '0' : $coef, 0];
        }
        $coef = ltrim(substr($s, 0, $dot).substr($s, $dot + 1), '0');

        return [$neg, $coef === '' ? '0' : $coef, strlen($s) - $dot - 1];
    }

    /** Texto canônico de `coef × 10^(-scale)`; `scale` pode ser negativo. */
    private static function build(bool $neg, string $coef, int $scale): string
    {
        $coef = ltrim($coef, '0');
        if ($coef === '') {
            return '0';
        }
        if ($scale <= 0) {
            $s = $coef.str_repeat('0', -$scale);
        } else {
            if (strlen($coef) <= $scale) {
                $coef = str_pad($coef, $scale + 1, '0', STR_PAD_LEFT);
            }
            $frac = rtrim(substr($coef, -$scale), '0');
            $s = substr($coef, 0, -$scale).($frac === '' ? '' : '.'.$frac);
        }

        return $neg ? '-'.$s : $s;
    }

    private static function scaleOf(string $canon): int
    {
        $dot = strpos($canon, '.');

        return $dot === false ? 0 : strlen($canon) - $dot - 1;
    }

    /** Decide se a parte mantida (`head`) sobe uma unidade, dado o primeiro dígito descartado e se há resto. */
    private static function roundsUp(string $head, string $digit, bool $more, int $mode): bool
    {
        $d = ord($digit) - 48;

        return match ($mode) {
            self::ROUND_DOWN => false,
            self::ROUND_UP => $d > 0 || $more,
            self::ROUND_HALF_UP => $d >= 5,
            default => $d > 5 || ($d === 5 && ($more || (ord($head[strlen($head) - 1]) - 48) % 2 === 1)),
        };
    }

    /** Arredonda para `sd` dígitos significativos. `sticky`: há resto não nulo além de `coef`. */
    private static function roundSig(bool $neg, string $coef, int $scale, int $sd, int $mode, bool $sticky = false): string
    {
        $len = strlen($coef);
        if ($len <= $sd) {
            return self::build($neg, $coef, $scale);
        }
        $head = substr($coef, 0, $sd);
        $more = $sticky || strspn($coef, '0', $sd + 1) < $len - $sd - 1;
        if (self::roundsUp($head, $coef[$sd], $more, $mode)) {
            $head = bcadd($head, '1', 0);
        }

        return self::build($neg, $head, $scale - ($len - $sd));
    }

    /** Resultado de uma operação exata do bcmath, arredondado para a precisão do motor. */
    private static function finalise(string $raw): self
    {
        if (strlen($raw) <= self::PRECISION) {
            if (str_contains($raw, '.')) {
                $raw = rtrim(rtrim($raw, '0'), '.');
            }

            return new self($raw === '-0' || $raw === '' || $raw === '-' ? '0' : $raw);
        }
        [$neg, $coef, $scale] = self::parts($raw);

        return new self(self::roundSig($neg, $coef, $scale, self::PRECISION, self::ROUND_HALF_EVEN));
    }

    // ---------- Aritmética ----------

    public function add(self|string|int $o): self
    {
        $o = self::of($o);

        return self::finalise(bcadd($this->v, $o->v, max(self::scaleOf($this->v), self::scaleOf($o->v))));
    }

    public function sub(self|string|int $o): self
    {
        $o = self::of($o);

        return self::finalise(bcsub($this->v, $o->v, max(self::scaleOf($this->v), self::scaleOf($o->v))));
    }

    public function mul(self|string|int $o): self
    {
        $o = self::of($o);

        return self::finalise(bcmul($this->v, $o->v, self::scaleOf($this->v) + self::scaleOf($o->v)));
    }

    public function div(self|string|int $o): self
    {
        $o = self::of($o);
        [$nb, $cb, $sb] = self::parts($o->v);
        if ($cb === '0') {
            throw new DivisionByZeroError('[DecimalError] Division by zero');
        }
        [$na, $ca, $sa] = self::parts($this->v);
        if ($ca === '0') {
            return self::zero();
        }
        // Quociente inteiro com pelo menos 42 dígitos: sobra o dígito de arredondamento e o resto indica o empate.
        $k = max(0, self::PRECISION + 2 - strlen($ca) + strlen($cb));
        $num = $ca.str_repeat('0', $k);
        $q = bcdiv($num, $cb, 0);
        $exact = bcmod($num, $cb, 0) === '0';

        return new self(self::roundSig($na !== $nb, $q, $sa - $sb + $k, self::PRECISION, self::ROUND_HALF_EVEN, ! $exact));
    }

    /** `x.pow(y)` do decimal.js. */
    public function pow(self|string|int $y): self
    {
        $y = self::of($y);
        if ($y->isZero()) {
            return self::one();
        }
        if ($this->isZero()) {
            if ($y->v[0] === '-') {
                throw new DivisionByZeroError('[DecimalError] Division by zero');
            }

            return self::zero();
        }
        if ($this->v === '1') {
            return $this;
        }
        if ($y->v === '1') {
            return self::finalise($this->v);
        }
        $yAbs = ltrim($y->v, '-');
        if (! str_contains($yAbs, '.') && bccomp($yAbs, self::MAX_SAFE_INTEGER, 0) <= 0) {
            $r = self::intPow($this->v, $yAbs);

            return $y->v[0] === '-' ? self::one()->div(new self($r)) : self::finalise($r);
        }
        if ($this->v[0] === '-') {
            throw new InvalidArgumentException('[DecimalError] NaN');
        }
        $s = self::WORK_SCALE;
        $z = bcmul($y->v, self::lnBc($this->v, $s), $s);
        if ($z[0] === '-') {
            $big = self::expBc(substr($z, 1), $s);
            $r = bcdiv('1', $big, $s + strlen($big));
        } else {
            $r = self::expBc($z, $s);
        }
        [$neg, $coef, $scale] = self::parts($r);

        return new self(self::roundSig($neg, $coef, $scale, self::PRECISION, self::ROUND_HALF_EVEN, true));
    }

    private static function mulExact(string $a, string $b): string
    {
        [$neg, $coef, $scale] = self::parts(bcmul($a, $b, self::scaleOf($a) + self::scaleOf($b)));

        return self::build($neg, $coef, $scale);
    }

    /**
     * `truncate(x.d, k)` do decimal.js: mantém as `k` primeiras palavras de 7 dígitos (alinhadas à vírgula).
     *
     * @return array{0: string, 1: bool, 2: bool, 3: int} valor, se truncou, se a última palavra mantida é zero e expoente decimal do último dígito mantido
     */
    private static function truncateWords(string $v, int $k): array
    {
        [$neg, $coef, $scale] = self::parts($v);
        if ($coef === '0') {
            return [$v, false, false, 0];
        }
        $e = strlen($coef) - 1 - $scale;
        $lead = (($e % self::LOG_BASE) + self::LOG_BASE) % self::LOG_BASE + 1;
        $keep = $lead + self::LOG_BASE * ($k - 1);
        if (strlen(rtrim($coef, '0')) <= $keep) {
            return [$v, false, false, 0];
        }
        $head = substr($coef, 0, $keep);
        $newScale = $scale - (strlen($coef) - $keep);

        return [self::build($neg, $head, $newScale), true, substr($head, -self::LOG_BASE) === str_repeat('0', self::LOG_BASE), -$newScale];
    }

    /** `intPow` do decimal.js: produtos exatos truncados em ceil(precision / 7 + 4) palavras; o chamador arredonda. */
    private static function intPow(string $x, string $n): string
    {
        $k = (int) ceil(self::PRECISION / self::LOG_BASE + 4);
        $r = '1';
        $isTruncated = false;
        $lastZero = false;
        $lastExp = 0;
        for (; ;) {
            if (bcmod($n, '2', 0) === '1') {
                [$r, $truncated, $lastZero, $lastExp] = self::truncateWords(self::mulExact($r, $x), $k);
                $isTruncated = $isTruncated || $truncated;
                if (! $truncated) {
                    $lastZero = false;
                }
            }
            $n = bcdiv($n, '2', 0);
            if ($n === '0') {
                // Garante o arredondamento correto quando houve truncamento: incrementa a última palavra se for zero.
                if ($isTruncated && $lastZero) {
                    $unit = $lastExp >= 0 ? '1'.str_repeat('0', $lastExp) : '0.'.str_repeat('0', -$lastExp - 1).'1';
                    $r = $r[0] === '-' ? bcsub($r, $unit, max(0, -$lastExp)) : bcadd($r, $unit, max(0, -$lastExp));
                }
                break;
            }
            [$x] = self::truncateWords(self::mulExact($x, $x), $k);
        }

        return $r;
    }

    /** ln(x), x > 0, com `s` casas: raízes sucessivas até perto de 1 e série de atanh. */
    private static function lnBc(string $x, int $s): string
    {
        $m = 0;
        while (bccomp($x, '1.01', $s) > 0 || bccomp($x, '0.99', $s) < 0) {
            $x = bcsqrt($x, $s);
            $m++;
        }
        $z = bcdiv(bcsub($x, '1', $s), bcadd($x, '1', $s), $s);
        $z2 = bcmul($z, $z, $s);
        $sum = $z;
        $term = $z;
        for ($n = 3; ; $n += 2) {
            $term = bcmul($term, $z2, $s);
            $add = bcdiv($term, (string) $n, $s);
            if (bccomp($add, '0', $s) === 0) {
                break;
            }
            $sum = bcadd($sum, $add, $s);
        }

        return bcmul($sum, bcpow('2', (string) ($m + 1), 0), $s);
    }

    /** exp(z), z >= 0, com `s` casas: redução por metades, série de Taylor e quadrados sucessivos. */
    private static function expBc(string $z, int $s): string
    {
        $k = 0;
        while (bccomp($z, '0.01', $s) > 0) {
            $z = bcdiv($z, '2', $s);
            $k++;
        }
        $sum = '1';
        $term = '1';
        for ($n = 1; ; $n++) {
            $term = bcdiv(bcmul($term, $z, $s), (string) $n, $s);
            if (bccomp($term, '0', $s) === 0) {
                break;
            }
            $sum = bcadd($sum, $term, $s);
        }
        for (; $k > 0; $k--) {
            $sum = bcmul($sum, $sum, $s);
        }

        return $sum;
    }

    // ---------- Arredondamento e saída ----------

    public function toDecimalPlaces(int $dp, int $mode = self::ROUND_HALF_EVEN): self
    {
        [$neg, $coef, $scale] = self::parts($this->v);
        if ($scale <= $dp) {
            return $this;
        }
        $drop = $scale - $dp;
        if (strlen($coef) <= $drop) {
            $coef = str_pad($coef, $drop + 1, '0', STR_PAD_LEFT);
        }
        $len = strlen($coef);
        $head = substr($coef, 0, $len - $drop);
        $more = strspn($coef, '0', $len - $drop + 1) < $drop - 1;
        if (self::roundsUp($head, $coef[$len - $drop], $more, $mode)) {
            $head = bcadd($head, '1', 0);
        }

        return new self(self::build($neg, $head, $dp));
    }

    public function toSignificantDigits(int $sd, int $mode = self::ROUND_HALF_EVEN): self
    {
        [$neg, $coef, $scale] = self::parts($this->v);

        return new self(self::roundSig($neg, $coef, $scale, $sd, $mode));
    }

    /** Sem `dp`: valor exato em notação comum. Com `dp`: arredonda (meio para o par) e completa as casas. */
    public function toFixed(?int $dp = null): string
    {
        if ($dp === null) {
            return $this->v;
        }
        $s = ltrim($this->toDecimalPlaces($dp, self::ROUND_HALF_EVEN)->v, '-');
        $have = self::scaleOf($s);
        if ($dp > $have) {
            $s .= ($have === 0 ? '.' : '').str_repeat('0', $dp - $have);
        }

        // O sinal vem do valor antes do arredondamento, como no decimal.js ("-0.001" → "-0.00").
        return ($this->v[0] === '-' ? '-' : '').$s;
    }

    public function __toString(): string
    {
        return $this->v;
    }

    public function abs(): self
    {
        return $this->v[0] === '-' ? new self(substr($this->v, 1)) : ($this->negZero ? self::zero() : $this);
    }

    public function cmp(self|string|int $o): int
    {
        $o = self::of($o);

        return bccomp($this->v, $o->v, max(self::scaleOf($this->v), self::scaleOf($o->v)));
    }

    public function eq(self|string|int $o): bool
    {
        return $this->cmp($o) === 0;
    }

    public function lt(self|string|int $o): bool
    {
        return $this->cmp($o) < 0;
    }

    public function lte(self|string|int $o): bool
    {
        return $this->cmp($o) <= 0;
    }

    public function gt(self|string|int $o): bool
    {
        return $this->cmp($o) > 0;
    }

    public function gte(self|string|int $o): bool
    {
        return $this->cmp($o) >= 0;
    }

    public function isZero(): bool
    {
        return $this->v === '0';
    }

    public function isNeg(): bool
    {
        return $this->negZero || $this->v[0] === '-';
    }

    // ---------- Únicas funções de arredondamento do módulo ----------

    public static function roundHalfEven(self $x, int $dp): self
    {
        return $x->toDecimalPlaces($dp, self::ROUND_HALF_EVEN);
    }

    public static function roundHalfUp(self $x, int $dp): self
    {
        return $x->toDecimalPlaces($dp, self::ROUND_HALF_UP);
    }

    /** R-070: A, J, H, M523, H523. */
    public static function roundInternal(self $x): self
    {
        return self::roundHalfEven($x, 2);
    }

    /** R-071: FJ das modalidades de Taxa Legal. */
    public static function round8(self $x): self
    {
        return self::roundHalfEven($x, 8);
    }

    /** R-072: exibição de valores. */
    public static function roundDisplay(self $x): self
    {
        return self::roundHalfUp($x, 2);
    }

    /** R-074: taxa da poupança (% a.m.). */
    public static function roundSavingsRate(self $x): self
    {
        return self::roundHalfUp($x, 4);
    }

    /** R-075: exibição de fatores na memória de cálculo (15 dígitos significativos). */
    public static function roundFactorDisplay(self $x): self
    {
        return $x->toSignificantDigits(15, self::ROUND_HALF_UP);
    }
}
