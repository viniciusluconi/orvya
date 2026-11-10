<?php

namespace App\Core\Shared;

use App\Core\Support\Js;

/** Origem de aquisição do cadastro (packages/shared/src/acquisition.ts). */
final class Acquisition
{
    public const ACQUISITION_DAYS = 90;

    /**
     * Partes de uma URL absoluta como `new URL()`: origem sem porta padrão e caminho normalizado. Inválida: null.
     *
     * @return array{protocol: string, hostname: string, origin: string, pathname: string}|null
     */
    public static function url(mixed $value): ?array
    {
        if (! is_string($value) || Js::trim($value) === '') {
            return null;
        }
        $parts = parse_url(Js::trim($value));
        if (! is_array($parts) || empty($parts['scheme']) || ! isset($parts['host']) || $parts['host'] === '') {
            return null;
        }
        $scheme = strtolower($parts['scheme']);
        $host = strtolower($parts['host']);
        $port = $parts['port'] ?? null;
        $default = ['http' => 80, 'https' => 443][$scheme] ?? null;
        $path = $parts['path'] ?? '';

        return [
            'protocol' => $scheme.':',
            'hostname' => $host,
            'origin' => $scheme.'://'.$host.($port !== null && $port !== $default ? ':'.$port : ''),
            'pathname' => $path === '' ? '/' : $path,
        ];
    }

    /**
     * Somente rotas públicas de entrada. Nunca persiste query, fragmento, credenciais ou caminhos de registros.
     *
     * @param array<string, mixed> $input
     * @param list<string> $origins
     * @return array<string, mixed>|null
     */
    public static function sanitizeAcquisitionTouch(array $input, array $origins, ?int $nowMs = null): ?array
    {
        $internal = array_map(static fn ($origin) => self::url($origin)['hostname'] ?? '', $origins);
        $landing = self::url($input['landing'] ?? null);
        if ($landing === null || ! in_array($landing['origin'], $origins, true)) {
            return null;
        }
        $path = preg_match('/^\/(?:$|planos\/?$|signup\/?$|plataforma\/?$|recursos\/[a-z0-9-]+\/?$)/D', $landing['pathname']) ? $landing['pathname'] : '/';
        $referrer = null;
        $ref = self::url($input['referrer'] ?? '');
        if ($ref !== null && in_array($ref['protocol'], ['http:', 'https:'], true) && ! in_array($ref['hostname'], $internal, true)
            && ! in_array($ref['hostname'], ['accounts.google.com', 'accounts.google.com.br'], true)) {
            $referrer = $ref['origin'];
        }
        $utms = [];
        foreach ($input as $key => $value) {
            if (str_starts_with((string) $key, 'utm_') && Js::truthy($value)) {
                $utms[$key] = $value;
            }
        }
        $fbc = $input['fbc'] ?? null;
        $fbp = $input['fbp'] ?? null;
        if ($utms === [] && ! $referrer && ! Js::truthy($fbc)) {
            return null;
        }

        return $utms + ['landing' => $landing['origin'].$path]
            + ($referrer ? ['referrer' => $referrer] : [])
            + (Js::truthy($fbc) ? ['fbc' => $fbc] : [])
            + (Js::truthy($fbp) ? ['fbp' => $fbp] : [])
            + ['at' => Js::isoFromMs($nowMs ?? Js::now())];
    }

    /**
     * @param array{first: ?array<string, mixed>, last: ?array<string, mixed>} $context
     * @param array<string, mixed>|null $touch
     * @return array{first: ?array<string, mixed>, last: ?array<string, mixed>}
     */
    public static function mergeAcquisition(array $context, ?array $touch): array
    {
        return $touch ? ['first' => ($context['first'] ?? null) ?? $touch, 'last' => $touch] : $context;
    }
}
