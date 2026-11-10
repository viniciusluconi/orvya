<?php

namespace App\Core\Shared;

/** Documentos brasileiros e número CNJ (packages/shared/src/validators.ts). */
final class Validators
{
    public static function onlyDigits(?string $value): string
    {
        return preg_replace('/\D/', '', $value ?? '') ?? '';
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
        $cnpj = self::onlyDigits($value);
        if (strlen($cnpj) !== 14 || preg_match('/^(\d)\1{13}$/D', $cnpj)) {
            return false;
        }

        return self::cnpjDigit(substr($cnpj, 0, 12)) === (int) $cnpj[12] && self::cnpjDigit(substr($cnpj, 0, 13)) === (int) $cnpj[13];
    }

    private static function cnpjDigit(string $digits): int
    {
        $weights = strlen($digits) === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
        $sum = 0;
        foreach ($weights as $i => $weight) {
            $sum += (int) $digits[$i] * $weight;
        }
        $rest = $sum % 11;

        return $rest < 2 ? 0 : 11 - $rest;
    }

    public static function isValidCpfCnpj(?string $value): bool
    {
        $digits = self::onlyDigits($value);

        return strlen($digits) === 11 ? self::isValidCpf($digits) : (strlen($digits) === 14 && self::isValidCnpj($digits));
    }

    public static function formatCpfCnpj(string $value): string
    {
        $d = self::onlyDigits($value);
        if (strlen($d) === 11) {
            return preg_replace('/(\d{3})(\d{3})(\d{3})(\d{2})/', '$1.$2.$3-$4', $d);
        }
        if (strlen($d) === 14) {
            return preg_replace('/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/', '$1.$2.$3/$4-$5', $d);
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
