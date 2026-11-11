<?php

namespace App\Modules\SearchApi;

use App\Core\Shared\Validators;
use App\Core\Support\Js;

/** Validação dos parâmetros de uma modalidade do catálogo (engine/lib/process-search/catalog.ts). */
final class ModalityParameters
{
    public const MODALITY_VALUE_MAX = 120;

    private const REQUIRED_MESSAGE = 'Obrigatório';

    private const CNJ_INVALID_MESSAGE = 'Número CNJ inválido. Confira os dígitos.';

    /** @param list<array<string, mixed>>|null $accepts */
    public static function cnjAccepted(string $digits, ?array $accepts): bool
    {
        if (! $accepts) {
            return true;
        }
        $jtr = substr($digits, 13, 3);
        $origin = substr($digits, 16);
        $first = $digits[0];
        foreach ($accepts as $rule) {
            $starts = static fn (array $prefixes) => (bool) array_filter($prefixes, static fn ($prefix) => str_starts_with($origin, $prefix));
            $equals = $rule['firstDigit']['equals'] ?? null;
            $not = $rule['firstDigit']['not'] ?? null;
            if ((! isset($rule['jtr']) || in_array($jtr, $rule['jtr'], true))
                && (! isset($rule['segments']) || in_array($digits[13], $rule['segments'], true))
                && (! isset($rule['origins']) || $starts($rule['origins']))
                && ! (isset($rule['excludeOrigins']) && $starts($rule['excludeOrigins']))
                && ($equals === null || $first === $equals)
                && ($not === null || $first !== $not)) {
                return true;
            }
        }

        return false;
    }

    private static function normalizeText(array $field, string $raw): string
    {
        $compact = (string) preg_replace('/\s+/u', '', $raw);

        return ! empty($field['uppercase']) ? (string) preg_replace('/[.\/-]/', '', mb_strtoupper($compact, 'UTF-8')) : $compact;
    }

    /**
     * @param  array{fields: list<array<string, mixed>>}  $modality
     * @param  array<string, mixed>  $input
     * @return array{ok: true, values: array<string, string>}|array{ok: false, fields: array<string, string>}
     */
    public static function validate(array $modality, array $input): array
    {
        $values = [];
        $errors = [];
        $known = array_column($modality['fields'], 'name');
        foreach (array_keys($input) as $key) {
            if (! in_array((string) $key, $known, true)) {
                $errors[$key] = 'Campo não aceito nesta modalidade.';
            }
        }
        foreach ($modality['fields'] as $field) {
            $name = $field['name'];
            $value = $input[$name] ?? null;
            $raw = is_string($value) ? Js::trim($value) : '';
            if ($raw === '') {
                if ($field['type'] === 'select' && array_key_exists('default', $field)) {
                    $values[$name] = $field['default'];
                } elseif ($field['required']) {
                    $errors[$name] = self::REQUIRED_MESSAGE;
                }

                continue;
            }
            if (Js::length($raw) > self::MODALITY_VALUE_MAX) {
                $errors[$name] = 'Valor longo demais.';

                continue;
            }
            if ($field['type'] === 'cnj') {
                $digits = Validators::onlyDigits($raw);
                if (strlen($digits) !== 20 || ! Validators::isValidCnj($digits)) {
                    $errors[$name] = self::CNJ_INVALID_MESSAGE;
                } elseif (! self::cnjAccepted($digits, $field['accepts'] ?? null)) {
                    $errors[$name] = $field['acceptsMessage'] ?? 'Este número não é desta modalidade.';
                } else {
                    $values[$name] = $digits;
                }
            } elseif ($field['type'] === 'text') {
                $normalized = self::normalizeText($field, $raw);
                $pattern = '/'.str_replace('/', '\/', $field['pattern']).'/uD';
                if (Js::length($normalized) > $field['maxLength'] || ! preg_match($pattern, $normalized)) {
                    $errors[$name] = $field['patternMessage'];
                } else {
                    $values[$name] = $normalized;
                }
            } elseif (! in_array($raw, array_column($field['options'], 'value'), true)) {
                $errors[$name] = 'Escolha uma das opções.';
            } else {
                $values[$name] = $raw;
            }
        }

        return $errors !== [] ? ['ok' => false, 'fields' => $errors] : ['ok' => true, 'values' => $values];
    }
}
