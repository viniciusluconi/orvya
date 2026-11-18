<?php

namespace App\Core\Support;

/**
 * Porte do `DateParser` do V8 (src/date/dateparser*.{h,cc}, Node 22), usado por `new Date(string)` no original.
 *
 * Primeiro tenta o formato ISO do ES5 (`[+-yy]yyyy[-MM[-DD]][THH:mm[:ss[.sss]][Z|±hh:mm]]`); o que sobra segue o
 * parser legado, compatível com o Safari: palavras antes do primeiro número são ignoradas, texto entre parênteses
 * também, `n:` é hora, um número solto é dia/mês/ano (`"0"` → 1º/1/2000, `"10/03/2026"` → 3 de outubro), nomes de
 * mês e de fuso (`UTC`, `GMT`, `EST`...) contam, `am`/`pm` ajustam a hora, e uma palavra desconhecida depois de um
 * número invalida a data.
 *
 * Fuso local: o servidor do original roda em UTC (docs/historico/portabilidade/GUIA_DE_PORTABILIDADE.md), então horário sem fuso — ISO com
 * hora ou qualquer formato legado sem fuso — é UTC, como lá. A entrada é lida em unidades UTF-16, como no V8.
 */
final class V8DateParser
{
    private const NONE = PHP_INT_MAX;

    private const MAX_SIGNIFICANT_DIGITS = 9;

    // Tipos de token: números negativos; palavras-chave usam o próprio tipo (>= 0), como em `DateToken`.
    private const T_INVALID = -6;

    private const T_UNKNOWN = -5;

    private const T_WHITESPACE = -4;

    private const T_NUMBER = -3;

    private const T_SYMBOL = -2;

    private const T_END = -1;

    // KeywordType
    private const K_INVALID = 0;

    private const K_MONTH_NAME = 1;

    private const K_TIME_ZONE_NAME = 2;

    private const K_TIME_SEPARATOR = 3;

    private const K_AM_PM = 4;

    /** KeywordTable::array: prefixo de 3 letras minúsculas, tipo e valor. */
    private const KEYWORDS = [
        ['jan', self::K_MONTH_NAME, 1], ['feb', self::K_MONTH_NAME, 2], ['mar', self::K_MONTH_NAME, 3],
        ['apr', self::K_MONTH_NAME, 4], ['may', self::K_MONTH_NAME, 5], ['jun', self::K_MONTH_NAME, 6],
        ['jul', self::K_MONTH_NAME, 7], ['aug', self::K_MONTH_NAME, 8], ['sep', self::K_MONTH_NAME, 9],
        ['oct', self::K_MONTH_NAME, 10], ['nov', self::K_MONTH_NAME, 11], ['dec', self::K_MONTH_NAME, 12],
        ['am', self::K_AM_PM, 0], ['pm', self::K_AM_PM, 12],
        ['ut', self::K_TIME_ZONE_NAME, 0], ['utc', self::K_TIME_ZONE_NAME, 0], ['z', self::K_TIME_ZONE_NAME, 0],
        ['gmt', self::K_TIME_ZONE_NAME, 0], ['cdt', self::K_TIME_ZONE_NAME, -5], ['cst', self::K_TIME_ZONE_NAME, -6],
        ['edt', self::K_TIME_ZONE_NAME, -4], ['est', self::K_TIME_ZONE_NAME, -5], ['mdt', self::K_TIME_ZONE_NAME, -6],
        ['mst', self::K_TIME_ZONE_NAME, -7], ['pdt', self::K_TIME_ZONE_NAME, -7], ['pst', self::K_TIME_ZONE_NAME, -8],
        ['t', self::K_TIME_SEPARATOR, 0],
    ];

    /** DateCache::kMaxTimeInMs e kMaxTimeBeforeUTCInMs. */
    private const MAX_TIME_MS = 8.64e15;

    private const MAX_TIME_BEFORE_UTC_MS = 8.64e15 + 864e6;

    /** @var list<int> unidades UTF-16 */
    private array $chars;

    private int $index = 0;

    private int $ch = 0;

    /** @var array{0: int, 1: int, 2: int} próximo token: tipo, valor, comprimento */
    private array $next;

    // DayComposer
    /** @var list<int> */
    private array $day = [];

    private int $namedMonth = self::NONE;

    private bool $isoDate = false;

    // TimeComposer
    /** @var list<int> */
    private array $time = [];

    private int $hourOffset = self::NONE;

    // TimeZoneComposer
    private int $tzSign = self::NONE;

    private int $tzHour = self::NONE;

    private int $tzMinute = self::NONE;

    private function __construct(string $s)
    {
        $units = unpack('v*', (string) mb_convert_encoding($s, 'UTF-16LE', 'UTF-8'));
        $this->chars = $units === false ? [] : array_values($units);
        $this->nextChar();
        $this->next = $this->scan();
    }

    /** Valor de `new Date(s).getTime()` em milissegundos, ou null para `Invalid Date`. */
    public static function parse(string $s): ?int
    {
        $parser = new self($s);
        $out = $parser->run();
        if ($out === null) {
            return null;
        }
        [$year, $month, $day, $hour, $minute, $second, $ms, $offset] = $out;
        $days = self::makeDay($year, $month, $day);
        if ($days === null) {
            return null;
        }
        $date = (float) $days * 864e5 + (float) ($hour * 3600000 + $minute * 60000 + $second * 1000 + $ms);
        if ($offset === null) {
            // Horário local; o fuso do servidor do original é UTC, então ToUTC não desloca.
            if ($date < -self::MAX_TIME_BEFORE_UTC_MS || $date > self::MAX_TIME_BEFORE_UTC_MS) {
                return null;
            }
        } else {
            $date -= $offset * 1000.0;
            if ($date < -self::MAX_TIME_MS || $date > self::MAX_TIME_MS) {
                return null;
            }
        }
        // TimeClip
        if (abs($date) > self::MAX_TIME_MS) {
            return null;
        }

        return (int) $date;
    }

    // ------------------------------------------------------------------ InputReader

    private function nextChar(): void
    {
        $this->ch = $this->chars[$this->index] ?? 0;
        $this->index++;
    }

    private static function isWhiteSpace(int $c): bool
    {
        return $c === 0x09 || $c === 0x0B || $c === 0x0C || $c === 0x20 || $c === 0xA0 || $c === 0xFEFF
            || $c === 0x1680 || ($c >= 0x2000 && $c <= 0x200A) || $c === 0x202F || $c === 0x205F || $c === 0x3000;
    }

    private static function isLineTerminator(int $c): bool
    {
        return $c === 0x0A || $c === 0x0D || $c === 0x2028 || $c === 0x2029;
    }

    private function isDigit(): bool
    {
        return $this->ch >= 0x30 && $this->ch <= 0x39;
    }

    private function readUnsignedNumeral(): int
    {
        $n = 0;
        $i = 0;
        while ($this->ch === 0x30) {
            $this->nextChar();
        }
        while ($this->isDigit()) {
            if ($i < self::MAX_SIGNIFICANT_DIGITS) {
                $n = $n * 10 + $this->ch - 0x30;
            }
            $i++;
            $this->nextChar();
        }

        return $n;
    }

    /** Palavra (caracteres >= 'A' que não são espaço); devolve o prefixo de 3 posições em minúsculas e o tamanho. */
    private function readWord(): array
    {
        $prefix = [0, 0, 0];
        for ($len = 0; $this->ch >= 0x41 && ! self::isWhiteSpace($this->ch); $this->nextChar(), $len++) {
            if ($len < 3) {
                $prefix[$len] = $this->ch | 0x20;
            }
        }

        return [$prefix, $len];
    }

    private function skipChar(int $c): bool
    {
        if ($this->ch === $c) {
            $this->nextChar();

            return true;
        }

        return false;
    }

    private function skipParentheses(): bool
    {
        if ($this->ch !== 0x28) {
            return false;
        }
        $balance = 0;
        do {
            if ($this->ch === 0x29) {
                $balance--;
            } elseif ($this->ch === 0x28) {
                $balance++;
            }
            $this->nextChar();
        } while ($balance > 0 && $this->ch !== 0);

        return true;
    }

    // ------------------------------------------------------------------ DateStringTokenizer

    /** @return array{0: int, 1: int, 2: int} */
    private function scan(): array
    {
        $pre = $this->index;
        if ($this->ch === 0) {
            return [self::T_END, 0, 0];
        }
        if ($this->isDigit()) {
            $n = $this->readUnsignedNumeral();

            return [self::T_NUMBER, $n, $this->index - $pre];
        }
        foreach ([0x3A, 0x2D, 0x2B, 0x2E, 0x29] as $symbol) { // : - + . )
            if ($this->skipChar($symbol)) {
                return [self::T_SYMBOL, $symbol, 1];
            }
        }
        if ($this->ch >= 0x41 && ! self::isWhiteSpace($this->ch)) {
            [$prefix, $length] = $this->readWord();
            [$type, $value] = self::lookup($prefix, $length);

            return [$type, $value, $length];
        }
        if (self::isWhiteSpace($this->ch) || self::isLineTerminator($this->ch)) {
            $this->nextChar();

            return [self::T_WHITESPACE, 0, $this->index - $pre];
        }
        if ($this->skipParentheses()) {
            return [self::T_UNKNOWN, 0, 0];
        }
        $this->nextChar();

        return [self::T_UNKNOWN, 0, 0];
    }

    /** @param array{0: int, 1: int, 2: int} $prefix @return array{0: int, 1: int} */
    private static function lookup(array $prefix, int $length): array
    {
        foreach (self::KEYWORDS as [$word, $type, $value]) {
            $j = 0;
            while ($j < 3 && $prefix[$j] === (isset($word[$j]) ? ord($word[$j]) : 0)) {
                $j++;
            }
            // Palavra maior que a palavra-chave só vale para nomes de mês.
            if ($j === 3 && ($length <= 3 || $type === self::K_MONTH_NAME)) {
                return [$type, $value];
            }
        }

        return [self::K_INVALID, 0];
    }

    /** @return array{0: int, 1: int, 2: int} */
    private function take(): array
    {
        $result = $this->next;
        $this->next = $this->scan();

        return $result;
    }

    private function skipSymbol(int $symbol): bool
    {
        if (self::isSymbol($this->next, $symbol)) {
            $this->next = $this->scan();

            return true;
        }

        return false;
    }

    // ------------------------------------------------------------------ DateToken

    private static function isNumber(array $t): bool
    {
        return $t[0] === self::T_NUMBER;
    }

    private static function isFixedLengthNumber(array $t, int $length): bool
    {
        return $t[0] === self::T_NUMBER && $t[2] === $length;
    }

    private static function isSymbol(array $t, int $symbol): bool
    {
        return $t[0] === self::T_SYMBOL && $t[1] === $symbol;
    }

    private static function isAsciiSign(array $t): bool
    {
        return $t[0] === self::T_SYMBOL && ($t[1] === 0x2D || $t[1] === 0x2B);
    }

    private static function asciiSign(array $t): int
    {
        return 44 - $t[1]; // 1 para '+', -1 para '-'
    }

    private static function isKeyword(array $t): bool
    {
        return $t[0] >= 0;
    }

    private static function isKeywordZ(array $t): bool
    {
        return $t[0] === self::K_TIME_ZONE_NAME && $t[2] === 1 && $t[1] === 0;
    }

    private static function between(int $x, int $lo, int $hi): bool
    {
        return $x >= $lo && $x <= $hi;
    }

    // ------------------------------------------------------------------ DateParser::Parse

    /** @return array{0: int, 1: int, 2: int, 3: int, 4: int, 5: int, 6: int, 7: ?int}|null */
    private function run(): ?array
    {
        $token = $this->parseEs5DateTime();
        if ($token[0] === self::T_INVALID) {
            return null;
        }
        $hasReadNumber = $this->day !== [];
        for (; $token[0] !== self::T_END; $token = $this->take()) {
            if (self::isNumber($token)) {
                $hasReadNumber = true;
                $n = $token[1];
                if ($this->skipSymbol(0x3A)) {
                    if ($this->skipSymbol(0x3A)) {
                        // n + "::"
                        if ($this->time !== []) {
                            return null;
                        }
                        $this->timeAdd($n);
                        $this->timeAdd(0);
                    } else {
                        // n + ":"
                        if (! $this->timeAdd($n)) {
                            return null;
                        }
                        if (self::isSymbol($this->next, 0x2E)) {
                            $this->take();
                        }
                    }
                } elseif ($this->skipSymbol(0x2E) && $this->timeIsExpecting($n)) {
                    $this->timeAdd($n);
                    if (! self::isNumber($this->next)) {
                        return null;
                    }
                    $ms = self::readMilliseconds($this->take());
                    $this->timeAddFinal($ms);
                } elseif ($this->tzIsExpecting($n)) {
                    $this->tzMinute = $n;
                } elseif ($this->timeIsExpecting($n)) {
                    $this->timeAddFinal($n);
                    // Depois de fechar a hora: fim, espaço, "Z", "+" ou "-".
                    $peek = $this->next;
                    if ($peek[0] !== self::T_END && $peek[0] !== self::T_WHITESPACE && ! self::isKeywordZ($peek) && ! self::isAsciiSign($peek)) {
                        return null;
                    }
                } else {
                    if (count($this->day) >= 3) {
                        return null;
                    }
                    $this->day[] = $n;
                    $this->skipSymbol(0x2D);
                }
            } elseif (self::isKeyword($token)) {
                [$type, $value] = $token;
                if ($type === self::K_AM_PM && $this->time !== []) {
                    $this->hourOffset = $value;
                } elseif ($type === self::K_MONTH_NAME) {
                    $this->namedMonth = $value;
                    $this->skipSymbol(0x2D);
                } elseif ($type === self::K_TIME_ZONE_NAME && $hasReadNumber) {
                    $this->tzSet($value);
                } else {
                    // Palavra desconhecida depois de um número invalida; antes, precisa estar separada do número.
                    if ($hasReadNumber || self::isNumber($this->next)) {
                        return null;
                    }
                }
            } elseif (self::isAsciiSign($token) && ($this->tzIsUtc() || $this->time !== [])) {
                // Deslocamento de fuso (só depois de UTC ou da hora).
                $this->tzSign = self::asciiSign($token) < 0 ? -1 : 1;
                $n = 0;
                $length = 0;
                if (self::isNumber($this->next)) {
                    $number = $this->take();
                    $length = $number[2];
                    $n = $number[1];
                }
                $hasReadNumber = true;
                if (self::isSymbol($this->next, 0x3A)) {
                    $this->tzHour = $n;
                    $this->tzMinute = self::NONE;
                } elseif ($length === 2 || $length === 1) {
                    $this->tzHour = $n; // GMT-8
                    $this->tzMinute = 0;
                } elseif ($length === 4 || $length === 3) {
                    $this->tzHour = intdiv($n, 100); // GMT-0800
                    $this->tzMinute = $n % 100;
                } else {
                    return null;
                }
            } elseif ((self::isAsciiSign($token) || self::isSymbol($token, 0x29)) && $hasReadNumber) {
                return null; // sinal ou ')' a mais depois de um número
            }
            // o resto (espaços e outros caracteres) é ignorado
        }

        $day = $this->dayWrite();
        $time = $day === null ? null : $this->timeWrite();
        if ($day === null || $time === null) {
            return null;
        }

        return [...$day, ...$time, $this->tzWrite()];
    }

    /** @return array{0: int, 1: int, 2: int} token não tratado pelo ISO (T_END quando a data ISO é completa) */
    private function parseEs5DateTime(): array
    {
        if (self::isAsciiSign($this->next)) {
            // Mantém o sinal, para o parser legado ver datas inválidas.
            $sign = $this->take();
            if (! self::isFixedLengthNumber($this->next, 6)) {
                return $sign;
            }
            $year = $this->take()[1];
            if (self::asciiSign($sign) < 0 && $year === 0) {
                return $sign;
            }
            $this->day[] = self::asciiSign($sign) * $year;
        } elseif (self::isFixedLengthNumber($this->next, 4)) {
            $this->day[] = $this->take()[1];
        } else {
            return $this->take();
        }
        if ($this->skipSymbol(0x2D)) {
            if (! self::isFixedLengthNumber($this->next, 2) || ! self::between($this->next[1], 1, 12)) {
                return $this->take();
            }
            $this->day[] = $this->take()[1];
            if ($this->skipSymbol(0x2D)) {
                if (! self::isFixedLengthNumber($this->next, 2) || ! self::between($this->next[1], 1, 31)) {
                    return $this->take();
                }
                $this->day[] = $this->take()[1];
            }
        }
        if ($this->next[0] !== self::K_TIME_SEPARATOR) {
            if ($this->next[0] !== self::T_END) {
                return $this->take();
            }
        } else {
            $this->take();
            if (! self::isFixedLengthNumber($this->next, 2) || ! self::between($this->next[1], 0, 24)) {
                return [self::T_INVALID, 0, 0];
            }
            // 24:00[:00[.000]] vale; nenhum outro horário começando em 24.
            $hourIs24 = $this->next[1] === 24;
            $this->timeAdd($this->take()[1]);
            if (! $this->skipSymbol(0x3A)) {
                return [self::T_INVALID, 0, 0];
            }
            if (! self::isFixedLengthNumber($this->next, 2) || ! self::between($this->next[1], 0, 59) || ($hourIs24 && $this->next[1] > 0)) {
                return [self::T_INVALID, 0, 0];
            }
            $this->timeAdd($this->take()[1]);
            if ($this->skipSymbol(0x3A)) {
                if (! self::isFixedLengthNumber($this->next, 2) || ! self::between($this->next[1], 0, 59) || ($hourIs24 && $this->next[1] > 0)) {
                    return [self::T_INVALID, 0, 0];
                }
                $this->timeAdd($this->take()[1]);
                if ($this->skipSymbol(0x2E)) {
                    if (! self::isNumber($this->next) || ($hourIs24 && $this->next[1] > 0)) {
                        return [self::T_INVALID, 0, 0];
                    }
                    // Mais ou menos que os três dígitos pedidos.
                    $this->timeAdd(self::readMilliseconds($this->take()));
                }
            }
            if (self::isKeywordZ($this->next)) {
                $this->take();
                $this->tzSet(0);
            } elseif (self::isSymbol($this->next, 0x2B) || self::isSymbol($this->next, 0x2D)) {
                $this->tzSign = $this->take()[1] === 0x2B ? 1 : -1;
                if (self::isFixedLengthNumber($this->next, 4)) {
                    // extensão hhmm
                    $hourMinute = $this->take()[1];
                    $hour = intdiv($hourMinute, 100);
                    $minute = $hourMinute % 100;
                    if (! self::between($hour, 0, 23) || ! self::between($minute, 0, 59)) {
                        return [self::T_INVALID, 0, 0];
                    }
                    $this->tzHour = $hour;
                    $this->tzMinute = $minute;
                } else {
                    if (! self::isFixedLengthNumber($this->next, 2) || ! self::between($this->next[1], 0, 23)) {
                        return [self::T_INVALID, 0, 0];
                    }
                    $this->tzHour = $this->take()[1];
                    if (! $this->skipSymbol(0x3A)) {
                        return [self::T_INVALID, 0, 0];
                    }
                    if (! self::isFixedLengthNumber($this->next, 2) || ! self::between($this->next[1], 0, 59)) {
                        return [self::T_INVALID, 0, 0];
                    }
                    $this->tzMinute = $this->take()[1];
                }
            }
            if ($this->next[0] !== self::T_END) {
                return [self::T_INVALID, 0, 0];
            }
        }
        // ES: sem fuso, só data é UTC e data com hora é local.
        if ($this->tzHour === self::NONE && $this->time === []) {
            $this->tzSet(0);
        }
        $this->isoDate = true;

        return [self::T_END, 0, 0];
    }

    /** Três primeiros dígitos significativos do numeral, deduzidos do valor e da quantidade de dígitos. */
    private static function readMilliseconds(array $token): int
    {
        [, $number, $length] = $token;
        if ($length === 1) {
            $number *= 100;
        } elseif ($length === 2) {
            $number *= 10;
        } elseif ($length > 3) {
            $length = min($length, self::MAX_SIGNIFICANT_DIGITS);
            $factor = 1;
            do {
                $factor *= 10;
                $length--;
            } while ($length > 3);
            $number = intdiv($number, $factor);
        }

        return $number;
    }

    // ------------------------------------------------------------------ TimeComposer

    private function timeAdd(int $n): bool
    {
        if (count($this->time) >= 4) {
            return false;
        }
        $this->time[] = $n;

        return true;
    }

    private function timeAddFinal(int $n): bool
    {
        if (! $this->timeAdd($n)) {
            return false;
        }
        while (count($this->time) < 4) {
            $this->time[] = 0;
        }

        return true;
    }

    private function timeIsExpecting(int $n): bool
    {
        $i = count($this->time);

        return ($i === 1 && self::between($n, 0, 59)) || ($i === 2 && self::between($n, 0, 59)) || ($i === 3 && self::between($n, 0, 999));
    }

    /** @return array{0: int, 1: int, 2: int, 3: int}|null */
    private function timeWrite(): ?array
    {
        [$hour, $minute, $second, $ms] = array_pad($this->time, 4, 0);
        if ($this->hourOffset !== self::NONE) {
            if (! self::between($hour, 0, 12)) {
                return null;
            }
            $hour = $hour % 12 + $this->hourOffset;
        }
        if (! self::between($hour, 0, 23) || ! self::between($minute, 0, 59) || ! self::between($second, 0, 59) || ! self::between($ms, 0, 999)) {
            // 24 vale com minutos, segundos e milissegundos zerados.
            if ($hour !== 24 || $minute !== 0 || $second !== 0 || $ms !== 0) {
                return null;
            }
        }

        return [$hour, $minute, $second, $ms];
    }

    // ------------------------------------------------------------------ TimeZoneComposer

    private function tzSet(int $offsetInHours): void
    {
        $this->tzSign = $offsetInHours < 0 ? -1 : 1;
        $this->tzHour = $offsetInHours * $this->tzSign;
        $this->tzMinute = 0;
    }

    private function tzIsExpecting(int $n): bool
    {
        return $this->tzHour !== self::NONE && $this->tzMinute === self::NONE && self::between($n, 0, 59);
    }

    private function tzIsUtc(): bool
    {
        return $this->tzHour === 0 && $this->tzMinute === 0;
    }

    /** Deslocamento em segundos, ou null para horário local. */
    private function tzWrite(): ?int
    {
        if ($this->tzSign === self::NONE) {
            return null;
        }
        $hour = $this->tzHour === self::NONE ? 0 : $this->tzHour;
        $minute = $this->tzMinute === self::NONE ? 0 : $this->tzMinute;
        $total = $hour * 3600 + $minute * 60;

        return $this->tzSign < 0 ? -$total : $total;
    }

    // ------------------------------------------------------------------ DayComposer

    /** @return array{0: int, 1: int, 2: int}|null ano, mês (0 a 11) e dia */
    private function dayWrite(): ?array
    {
        if ($this->day === []) {
            return null;
        }
        // Dia e mês valem 1 quando faltam (o V8 completa os três campos antes de decidir a ordem).
        $comp = array_pad($this->day, 3, 1);
        $year = 0; // ano padrão 0 (→ 2000), compatível com o KJS
        if ($this->namedMonth === self::NONE) {
            if ($this->isoDate || ! self::between($comp[0], 1, 31)) {
                [$year, $month, $day] = $comp; // AMD
            } else {
                [$month, $day, $year] = $comp; // MD(A)
            }
        } else {
            $month = $this->namedMonth;
            if (! self::between($comp[0], 1, 31)) {
                [$year, $day] = $comp; // AMD, MAD ou ADM
            } else {
                [$day, $year] = $comp; // DMA, MDA ou DAM
            }
        }
        if (! $this->isoDate) {
            if (self::between($year, 0, 49)) {
                $year += 2000;
            } elseif (self::between($year, 50, 99)) {
                $year += 1900;
            }
        }
        if (! self::between($month, 1, 12) || ! self::between($day, 1, 31)) {
            return null;
        }

        return [$year, $month - 1, $day];
    }

    /** MakeDay do V8 (dias desde 1970-01-01), com o ano limitado a ±1.000.000. */
    private static function makeDay(int $year, int $month, int $day): ?int
    {
        if ($year < -1000000 || $year > 1000000) {
            return null;
        }
        $year += intdiv($month, 12);
        $month %= 12;
        $y = $year + 399999;
        $base = 365 * (1970 + 399999) + intdiv(1970 + 399999, 4) - intdiv(1970 + 399999, 100) + intdiv(1970 + 399999, 400);
        $days = 365 * $y + intdiv($y, 4) - intdiv($y, 100) + intdiv($y, 400) - $base;
        $leap = $year % 4 === 0 && ($year % 100 !== 0 || $year % 400 === 0);
        $days += ($leap ? [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335] : [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334])[$month];

        return $days - 1 + $day;
    }
}
