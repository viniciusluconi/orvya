<?php

namespace App\Core\Support;

/**
 * `URL.canParse(s)` do padrão WHATWG, usado pelo `z.string().url()` do zod 4.6.7 (REV-004).
 * Só decide se o endereço é válido; caminho, query e fragmento nunca invalidam (o parser os codifica).
 * Cobre esquema, autoridade (credenciais, host, porta), host de domínio com IDNA UTS46, IPv4 nos formatos
 * aceitos pelo WHATWG (decimal, octal, hexadecimal, 1 a 4 partes), IPv6 e o caso especial de `file:`.
 */
final class WhatwgUrl
{
    private const SPECIAL = ['ftp', 'file', 'http', 'https', 'ws', 'wss'];

    /** Erros do ICU que o WHATWG não aplica (CheckHyphens=false, VerifyDnsLength=false). */
    private const IGNORED_IDNA_ERRORS = IDNA_ERROR_EMPTY_LABEL | IDNA_ERROR_LABEL_TOO_LONG | IDNA_ERROR_DOMAIN_NAME_TOO_LONG
        | IDNA_ERROR_LEADING_HYPHEN | IDNA_ERROR_TRAILING_HYPHEN | IDNA_ERROR_HYPHEN_3_4;

    public static function canParse(string $input): bool
    {
        if (! mb_check_encoding($input, 'UTF-8')) {
            return false;
        }
        // O parser remove C0 e espaço nas pontas e todo TAB, LF e CR antes de começar.
        $s = str_replace(["\t", "\n", "\r"], '', (string) preg_replace('/^[\x00-\x20]+|[\x00-\x20]+$/D', '', $input));
        if (! preg_match('/^([a-zA-Z][a-zA-Z0-9+\-.]*):(.*)$/sD', $s, $m)) {
            return false;
        }
        $scheme = strtolower($m[1]);
        $rest = $m[2];
        if ($scheme === 'file') {
            return self::file($rest);
        }
        if (in_array($scheme, self::SPECIAL, true)) {
            // Esquemas especiais ignoram qualquer quantidade de barras ("https:a.com" e "https:///a.com" valem).
            return self::authority((string) preg_replace('~^[/\\\\]*~', '', $rest), true);
        }
        if (str_starts_with($rest, '//')) {
            return self::authority(substr($rest, 2), false);
        }

        return true; // caminho opaco (mailto:, javascript:, data:...)
    }

    private static function authority(string $rest, bool $special): bool
    {
        $authority = substr($rest, 0, strcspn($rest, $special ? '/\\?#' : '/?#'));
        $at = strrpos($authority, '@');
        $hostPort = $at === false ? $authority : substr($authority, $at + 1);
        if ($at !== false && $hostPort === '') {
            return false;
        }
        $host = $hostPort;
        $port = null;
        $inside = false;
        for ($i = 0, $n = strlen($hostPort); $i < $n; $i++) {
            $c = $hostPort[$i];
            if ($c === '[') {
                $inside = true;
            } elseif ($c === ']') {
                $inside = false;
            } elseif ($c === ':' && ! $inside) {
                $host = substr($hostPort, 0, $i);
                $port = substr($hostPort, $i + 1);
                break;
            }
        }
        if ($port !== null) {
            if ($host === '' || ($port !== '' && (! ctype_digit($port) || (int) ltrim($port, '0') > 65535 || strlen(ltrim($port, '0')) > 5))) {
                return false;
            }
        }
        if ($host === '') {
            return ! $special;
        }

        return self::host($host, ! $special);
    }

    private static function file(string $rest): bool
    {
        if (! preg_match('~^[/\\\\]{2}~', $rest)) {
            return true;
        }
        $rest = substr($rest, 2);
        $host = substr($rest, 0, strcspn($rest, '/\\?#'));
        if ($host === '' || preg_match('/^[a-zA-Z][:|]$/D', $host)) {
            return true; // sem host, ou letra de unidade do Windows (vira caminho)
        }

        return self::host($host, false);
    }

    private static function host(string $input, bool $opaque): bool
    {
        if (str_starts_with($input, '[')) {
            return str_ends_with($input, ']') && filter_var(substr($input, 1, -1), FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false;
        }
        if ($opaque) {
            // Host opaco (esquemas não especiais): só os code points proibidos, sem decodificar.
            return ! preg_match('/[\x00\t\n\r #\/:<>?@\[\\\\\]^|]/', $input);
        }
        $decoded = (string) preg_replace_callback('/%([0-9a-fA-F]{2})/', static fn ($m) => chr(hexdec($m[1])), $input);
        if (! mb_check_encoding($decoded, 'UTF-8')) {
            return false;
        }
        $ascii = self::domainToAscii($decoded);
        if ($ascii === null || $ascii === '' || preg_match('/[\x00-\x20#%\/:<>?@\[\\\\\]^|\x7F]/', $ascii)) {
            return false;
        }

        return ! self::endsInNumber($ascii) || self::ipv4($ascii);
    }

    private static function domainToAscii(string $domain): ?string
    {
        // Só ASCII e sem rótulo punycode: o UTS46 apenas passa para minúsculas (o ICU recusa nomes longos demais).
        if (! preg_match('/[^\x00-\x7F]/', $domain) && ! preg_match('/(?:^|\.)xn--/i', $domain)) {
            return strtolower($domain);
        }
        $ascii = self::icu($domain);
        if ($ascii !== false) {
            return $ascii;
        }
        // O ICU do PHP não aceita entradas longas (acima de ~250 caracteres), que o WHATWG aceita sem VerifyDnsLength.
        // O mapeamento UTS46 é por caractere: valida em pedaços e junta o resultado, usado só nas checagens seguintes.
        $out = '';
        foreach (mb_str_split($domain, 50, 'UTF-8') as $chunk) {
            $part = self::icu($chunk);
            if (! is_string($part)) {
                return null;
            }
            $out .= $part;
        }

        return $out;
    }

    /** Resultado do ICU; null quando o domínio é inválido, false quando o ICU não processou (entrada longa). */
    private static function icu(string $domain): string|false|null
    {
        $info = [];
        idn_to_ascii($domain, IDNA_NONTRANSITIONAL_TO_ASCII | IDNA_CHECK_BIDI | IDNA_CHECK_CONTEXTJ, INTL_IDNA_VARIANT_UTS46, $info);
        if (! isset($info['result'])) {
            return false;
        }
        if ((($info['errors'] ?? 0) & ~self::IGNORED_IDNA_ERRORS) !== 0) {
            return null;
        }

        return (string) $info['result'];
    }

    private static function endsInNumber(string $host): bool
    {
        $parts = explode('.', $host);
        if (end($parts) === '') {
            if (count($parts) === 1) {
                return false;
            }
            array_pop($parts);
        }
        $last = (string) end($parts);

        return ($last !== '' && ctype_digit($last)) || (bool) preg_match('/^0[xX][0-9a-fA-F]*$/D', $last);
    }

    private static function ipv4(string $host): bool
    {
        $parts = explode('.', $host);
        if (end($parts) === '' && count($parts) > 1) {
            array_pop($parts);
        }
        if (count($parts) > 4) {
            return false;
        }
        $numbers = [];
        foreach ($parts as $part) {
            $n = self::ipv4Number($part);
            if ($n === null) {
                return false;
            }
            $numbers[] = $n;
        }
        $last = array_pop($numbers);
        foreach ($numbers as $n) {
            if (bccomp($n, '255') > 0) {
                return false;
            }
        }

        return bccomp($last, bcpow('256', (string) (5 - count($parts)))) < 0;
    }

    /** Número de uma parte do IPv4 (decimal, octal com 0 inicial, hexadecimal com 0x), em texto para o bcmath. */
    private static function ipv4Number(string $part): ?string
    {
        if ($part === '') {
            return null;
        }
        $radix = 10;
        if (preg_match('/^0[xX]/', $part)) {
            $radix = 16;
            $part = substr($part, 2);
        } elseif (strlen($part) > 1 && $part[0] === '0') {
            $radix = 8;
            $part = substr($part, 1);
        }
        if ($part === '') {
            return '0';
        }
        $valid = match ($radix) {
            16 => ctype_xdigit($part),
            8 => (bool) preg_match('/^[0-7]+$/D', $part),
            default => ctype_digit($part),
        };
        if (! $valid) {
            return null;
        }
        $value = '0';
        foreach (str_split(strtolower($part)) as $digit) {
            $value = bcadd(bcmul($value, (string) $radix), (string) hexdec($digit));
        }

        return $value;
    }
}
