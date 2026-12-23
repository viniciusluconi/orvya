<?php

namespace App\Core\Shared;

/** Documentos brasileiros e número CNJ (packages/shared/src/validators.ts). */
final class Validators
{
    public static function onlyDigits(?string $value): string
    {
        return preg_replace('/\D/', '', $value ?? '') ?? '';
    }

    /**
     * CPF ou CNPJ sem máscara, como o Orvya guarda. O CNPJ alfanumérico (IN RFB 2.229/2024) tem letras maiúsculas ou
     * números nas 12 primeiras posições e 2 dígitos no fim; qualquer outro texto fica só com os dígitos. "CPF52998224725"
     * tem esse mesmo formato: três letras antes de um CPF válido são o rótulo, salvo se o conjunto for um CNPJ válido.
     */
    public static function cleanCpfCnpj(?string $value): string
    {
        $text = (string) preg_replace('/^\s*(?:CPF\s*\/\s*CNPJ|CPF|CNPJ)\b/i', '', $value ?? '');
        $clean = strtoupper((string) preg_replace('/[^0-9A-Za-z]/', '', $text));
        if (! preg_match('/^[0-9A-Z]{12}\d{2}$/D', $clean)) {
            return self::onlyDigits($text);
        }

        return preg_match('/^[A-Z]{3}(\d{11})$/D', $clean, $m) && self::isValidCpf($m[1]) && ! self::cnpjDigitsMatch($clean) ? $m[1] : $clean;
    }

    /**
     * Pedaço de CPF ou CNPJ digitado numa busca: com letras e números juntos ("12.ABC.345"), é do CNPJ alfanumérico;
     * senão, os dígitos do texto.
     */
    public static function documentTerm(string $term): string
    {
        $term = trim($term);
        if (preg_match('/^(?=.*\d)(?=.*[A-Za-z])[0-9A-Za-z.\/-]{1,18}$/D', $term)) {
            return strtoupper((string) preg_replace('/[^0-9A-Za-z]/', '', $term));
        }

        return self::onlyDigits($term);
    }

    public static function isValidCpf(?string $value): bool
    {
        $cpf = self::onlyDigits($value);
        if (strlen($cpf) !== 11 || preg_match('/^(\d)\1{10}$/D', $cpf)) {
            return false;
        }

        return self::cpfDigit(substr($cpf, 0, 9)) === (int) $cpf[9] && self::cpfDigit(substr($cpf, 0, 10)) === (int) $cpf[10];
    }

    private static function cpfDigit(string $digits): int
    {
        $sum = 0;
        $length = strlen($digits);
        for ($i = 0; $i < $length; $i++) {
            $sum += (int) $digits[$i] * ($length + 1 - $i);
        }
        $rest = ($sum * 10) % 11;

        return $rest === 10 ? 0 : $rest;
    }

    public static function isValidCnpj(?string $value): bool
    {
        $cnpj = self::cleanCpfCnpj($value);
        if (strlen($cnpj) !== 14 || preg_match('/^(\d)\1{13}$/D', $cnpj)) {
            return false;
        }

        return self::cnpjDigitsMatch($cnpj);
    }

    private static function cnpjDigitsMatch(string $cnpj): bool
    {
        return self::cnpjDigit(substr($cnpj, 0, 12)) === (int) $cnpj[12] && self::cnpjDigit(substr($cnpj, 0, 13)) === (int) $cnpj[13];
    }

    /** Cada posição vale o código ASCII menos 48: os números valem eles mesmos e as letras, de A = 17 a Z = 42. */
    private static function cnpjDigit(string $base): int
    {
        $weights = strlen($base) === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
        $sum = 0;
        foreach ($weights as $i => $weight) {
            $sum += (ord($base[$i]) - 48) * $weight;
        }
        $rest = $sum % 11;

        return $rest < 2 ? 0 : 11 - $rest;
    }

    public static function isValidCpfCnpj(?string $value): bool
    {
        $document = self::cleanCpfCnpj($value);

        return strlen($document) === 11 ? self::isValidCpf($document) : (strlen($document) === 14 && self::isValidCnpj($document));
    }

    public static function formatCpfCnpj(string $value): string
    {
        $d = self::cleanCpfCnpj($value);
        if (strlen($d) === 11) {
            return preg_replace('/(\d{3})(\d{3})(\d{3})(\d{2})/', '$1.$2.$3-$4', $d);
        }
        if (strlen($d) === 14) {
            return preg_replace('/^(.{2})(.{3})(.{3})(.{4})(.{2})$/D', '$1.$2.$3/$4-$5', $d);
        }

        return $value;
    }

    /** Dígitos verificadores de CPF a partir de 9 dígitos base (dados fictícios do seed). */
    public static function cpfFromBase(string $base9): string
    {
        $d = substr(str_pad(self::onlyDigits($base9), 9, '0', STR_PAD_LEFT), 0, 9);
        $first = self::cpfDigit($d);

        return $d.$first.self::cpfDigit($d.$first);
    }

    public static function cnpjFromBase(string $base12): string
    {
        $d = substr(str_pad(self::onlyDigits($base12), 12, '0', STR_PAD_LEFT), 0, 12);
        $first = self::cnpjDigit($d);

        return $d.$first.self::cnpjDigit($d.$first);
    }

    private static function mod97(string $digits): int
    {
        $rest = 0;
        foreach (str_split($digits) as $char) {
            $rest = ($rest * 10 + (int) $char) % 97;
        }

        return $rest;
    }

    public static function cnjCheckDigits(string $n7, string $year, string $j, string $tr, string $origin): string
    {
        return str_pad((string) (98 - self::mod97($n7.$year.$j.$tr.$origin.'00')), 2, '0', STR_PAD_LEFT);
    }

    public static function isValidCnj(?string $value): bool
    {
        $d = self::onlyDigits($value);
        if (strlen($d) !== 20) {
            return false;
        }

        return self::cnjCheckDigits(substr($d, 0, 7), substr($d, 9, 4), substr($d, 13, 1), substr($d, 14, 2), substr($d, 16, 4)) === substr($d, 7, 2);
    }

    public static function formatCnj(string $value): string
    {
        $d = self::onlyDigits($value);
        if (strlen($d) !== 20) {
            return $value;
        }

        return substr($d, 0, 7).'-'.substr($d, 7, 2).'.'.substr($d, 9, 4).'.'.substr($d, 13, 1).'.'.substr($d, 14, 2).'.'.substr($d, 16, 4);
    }

    public static function isValidEmail(?string $value): bool
    {
        return (bool) preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/Du', $value ?? '');
    }
}
