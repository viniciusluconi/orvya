<?php

namespace App\Core\Validation;

/**
 * Mensagens padrão em português, devolvidas quando o esquema não define mensagem própria.
 * O original usa as mensagens padrão do zod 4 em inglês ("Too small: expected…"); a revisão funcional (REV-024)
 * pediu que a API responda sempre em português. Os códigos e caminhos dos problemas continuam os do zod.
 */
final class Messages
{
    private const FORMATS = [
        'email' => 'E-mail inválido',
        'url' => 'URL inválida',
        'uuid' => 'UUID inválido',
        'datetime' => 'Data/hora inválida',
        'date' => 'Data inválida',
        'time' => 'Hora inválida',
    ];

    private const TYPES = [
        'string' => 'texto',
        'number' => 'número',
        'int' => 'número inteiro',
        'bigint' => 'número inteiro',
        'boolean' => 'verdadeiro ou falso',
        'array' => 'lista',
        'object' => 'objeto',
        'record' => 'objeto',
        'null' => 'nulo',
        'undefined' => 'vazio',
        'date' => 'data',
        'NaN' => 'NaN',
        'Infinity' => 'infinito',
        'nonoptional' => 'valor',
    ];

    public static function for(array $issue): string
    {
        return match ($issue['code']) {
            'invalid_type' => self::invalidType($issue),
            'invalid_value' => self::invalidValue($issue['values']),
            'too_big' => self::size($issue, 'big'),
            'too_small' => self::size($issue, 'small'),
            'invalid_format' => self::format($issue),
            'not_multiple_of' => 'Deve ser múltiplo de '.$issue['divisor'],
            'unrecognized_keys' => (count($issue['keys']) > 1 ? 'Chaves não reconhecidas: ' : 'Chave não reconhecida: ').implode(', ', array_map(static fn ($k) => '"'.$k.'"', $issue['keys'])),
            'invalid_key' => 'Chave inválida',
            'invalid_element' => 'Valor inválido na lista',
            'invalid_union' => ! empty($issue['options'])
                ? 'Valor de discriminação inválido. Esperado '.implode(' | ', array_map(static fn ($o) => "'".self::plain($o)."'", $issue['options']))
                : 'Valor inválido',
            default => 'Valor inválido',
        };
    }

    private static function invalidType(array $issue): string
    {
        $input = $issue['input'] ?? null;
        if ($input === Undefined::get() && ($issue['received'] ?? null) === null) {
            return 'Obrigatório';
        }
        $received = $issue['received'] ?? self::parsedType($input);

        return 'Tipo inválido: esperado '.(self::TYPES[$issue['expected']] ?? $issue['expected']).', recebido '.(self::TYPES[$received] ?? $received);
    }

    private static function invalidValue(array $values): string
    {
        if (count($values) === 1) {
            return 'Valor inválido: esperado '.self::stringify($values[0]);
        }

        return 'Opção inválida: use um destes valores: '.implode(' | ', array_map(self::stringify(...), $values));
    }

    private static function stringify(mixed $value): string
    {
        return is_string($value) ? '"'.$value.'"' : self::plain($value);
    }

    private static function plain(mixed $value): string
    {
        return is_bool($value) ? ($value ? 'true' : 'false') : ($value === null ? 'null' : (string) $value);
    }

    private static function size(array $issue, string $direction): string
    {
        $origin = $issue['origin'] ?? 'value';
        $big = $direction === 'big';
        $limit = $big ? $issue['maximum'] : $issue['minimum'];
        $inclusive = (bool) ($issue['inclusive'] ?? false);
        $unit = ['string' => 'caracteres', 'array' => 'itens', 'set' => 'itens', 'file' => 'bytes', 'map' => 'itens'][$origin] ?? null;
        if ($unit === null) {
            if ($big) {
                return $inclusive ? "Deve ser menor ou igual a $limit" : "Deve ser menor que $limit";
            }

            return $inclusive ? "Deve ser maior ou igual a $limit" : "Deve ser maior que $limit";
        }
        if (! empty($issue['exact'])) {
            return "Deve ter exatamente $limit $unit";
        }
        if (! $big && $inclusive && (int) $limit === 1) {
            return $origin === 'string' ? 'Obrigatório' : 'Informe ao menos 1 item';
        }
        if (! $inclusive) {
            $limit = $big ? $limit - 1 : $limit + 1;
        }

        return ($big ? 'Máximo de ' : 'Mínimo de ')."$limit $unit";
    }

    private static function format(array $issue): string
    {
        return match ($issue['format']) {
            'starts_with' => 'Texto inválido: deve começar com "'.$issue['needle'].'"',
            'ends_with' => 'Texto inválido: deve terminar com "'.$issue['needle'].'"',
            'includes' => 'Texto inválido: deve conter "'.$issue['needle'].'"',
            'regex' => 'Formato inválido: deve corresponder ao padrão '.self::jsPattern((string) $issue['pattern']),
            default => self::FORMATS[$issue['format']] ?? 'Formato inválido',
        };
    }

    /** Padrão como o JS o exibiria: sem o modificador `D`, que só existe no PCRE (ancoragem estrita de `$`). */
    private static function jsPattern(string $pattern): string
    {
        return preg_replace_callback('~/([a-zA-Z]*)$~D', static fn ($m) => '/'.str_replace('D', '', $m[1]), $pattern) ?? $pattern;
    }

    private static function parsedType(mixed $data): string
    {
        return match (true) {
            $data === Undefined::get() => 'undefined',
            $data === null => 'null',
            is_string($data) => 'string',
            is_bool($data) => 'boolean',
            is_int($data), is_float($data) => is_float($data) && is_nan($data) ? 'NaN' : 'number',
            is_array($data) => $data !== [] && ! array_is_list($data) ? 'object' : 'array',
            $data instanceof JsonList => 'array',
            default => 'object',
        };
    }
}
