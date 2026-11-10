<?php

namespace App\Modules\Matters;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\ZodError;
use Illuminate\Support\Carbon;

/** Validação com caminhos em colchetes, datas, If-Match e erros compartilhados do módulo (matters.util.ts). */
final class MattersUtil
{
    /** @param list<string|int> $path */
    public static function bracketPath(array $path): string
    {
        $out = '';
        foreach ($path as $key) {
            if (is_int($key)) {
                $out .= "[$key]";
            } else {
                $out = $out !== '' ? "$out.$key" : (string) $key;
            }
        }

        return $out;
    }

    /**
     * Igual a `Controller::validated`, mas formata índices de lista como `parties[1].contactId` (contrato de `zb` no original).
     */
    public static function zb(Schema $schema, mixed $value): mixed
    {
        $result = $schema->safeParse($value ?? []);
        if ($result['success']) {
            return $result['data'];
        }
        /** @var ZodError $error */
        $error = $result['error'];

        throw Errors::validation(array_map(static fn (array $issue) => ['path' => self::bracketPath($issue['path']), 'message' => $issue['message']], $error->issues));
    }

    /** Início do dia (America/Sao_Paulo, UTC-3 fixo) para filtros de período sobre instantes. */
    public static function dayStart(string $iso): Carbon
    {
        return Carbon::parse("{$iso}T00:00:00.000-03:00")->utc();
    }

    public static function dayEnd(string $iso): Carbon
    {
        return Carbon::parse("{$iso}T23:59:59.999-03:00")->utc();
    }

    /** Datas puras (coluna date). */
    public static function pureDate(string $iso): Carbon
    {
        return Carbon::parse(substr($iso, 0, 10).'T00:00:00.000Z')->utc();
    }

    /** Data + hora local (America/Sao_Paulo) → instante UTC. */
    public static function localDateTime(string $date, ?string $time = null): Carbon
    {
        $time = $time !== null && $time !== '' ? $time : '00:00';

        return Carbon::parse("{$date}T{$time}:00.000-03:00")->utc();
    }

    /** Lê `If-Match: <version>` (aceita aspas e prefixo W/). */
    public static function parseIfMatch(string|array|null $header): ?int
    {
        $value = is_array($header) ? ($header[0] ?? null) : $header;
        if ($value === null || $value === '') {
            return null;
        }

        return preg_match('/([0-9]+)/', $value, $match) ? (int) $match[1] : null;
    }

    public static function VERSION_CONFLICT(): AppError
    {
        return Errors::conflict('VERSION_CONFLICT', 'Este registro foi alterado por outra pessoa. Recarregue a página e tente novamente.');
    }

    public static function MATTER_HAS_FINANCIAL_ENTRIES(): AppError
    {
        return Errors::conflict('MATTER_HAS_FINANCIAL_ENTRIES', 'Não é possível excluir processos com lançamentos financeiros vinculados.');
    }

    public static function num(mixed $value): int|float
    {
        return $value === null ? 0 : Js::number($value);
    }

    public static function round2(int|float $value): float
    {
        return Money::round($value * 100) / 100;
    }

    /** `value.toFixed(2)` de um número já arredondado. */
    public static function fixed2(int|float $value): string
    {
        return number_format($value, 2, '.', '');
    }

    /** Trecho do título usado em nomes de arquivo: até 40 caracteres, sem pontuação. */
    public static function fileSlug(string $title): string
    {
        return (string) preg_replace('/[^\p{L}\p{N}]+/u', '-', mb_substr($title, 0, 40));
    }

    /** Conteúdo enviado em arquivo, como `buffer.toString('utf8')`: bytes inválidos viram U+FFFD. */
    public static function utf8(string $buffer): string
    {
        $previous = mb_substitute_character();
        mb_substitute_character(0xFFFD);
        $text = mb_scrub($buffer, 'UTF-8');
        mb_substitute_character($previous);

        return $text;
    }
}
