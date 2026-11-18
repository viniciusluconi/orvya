<?php

namespace App\Core\Shared;

use Illuminate\Support\Carbon;
use Normalizer;

/**
 * Origem do acesso (packages/shared/src/origin.ts): parâmetros de campanha, identificadores de clique de anúncio,
 * códigos de convênio, indicação e cupom, a página de entrada, o domínio de referência e o momento da chegada. Chegam
 * pela URL, sem cookie; aqui só são saneados. Valor inválido some, nunca bloqueia o cadastro nem o checkout.
 */
final class Origin
{
    public const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id'];

    public const CLICK_KEYS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'];

    public const CODE_KEYS = ['parceiro', 'indicacao', 'cupom'];

    public const ARRIVAL_KEYS = ['lp', 'src', 'ts'];

    /** Chave da origem => coluna de "TenantAttribution". */
    public const COLUMNS = [
        'utm_source' => 'utmSource', 'utm_medium' => 'utmMedium', 'utm_campaign' => 'utmCampaign', 'utm_term' => 'utmTerm',
        'utm_content' => 'utmContent', 'utm_id' => 'utmId', 'gclid' => 'gclid', 'gbraid' => 'gbraid', 'wbraid' => 'wbraid',
        'fbclid' => 'fbclid', 'msclkid' => 'msclkid', 'parceiro' => 'partnerCode', 'indicacao' => 'referralCode',
        'cupom' => 'couponCode', 'lp' => 'landingPage', 'src' => 'referrerDomain', 'ts' => 'arrivedAt',
    ];

    private const OWN_DOMAINS = ['orvya.net', 'localhost'];

    /** @return list<string> */
    public static function keys(): array
    {
        return [...self::UTM_KEYS, ...self::CLICK_KEYS, ...self::CODE_KEYS, ...self::ARRIVAL_KEYS];
    }

    public static function isOwnDomain(string $host): bool
    {
        $host = strtolower($host);
        foreach (self::OWN_DOMAINS as $domain) {
            if ($host === $domain || str_ends_with($host, ".$domain")) {
                return true;
            }
        }

        return in_array($host, ['127.0.0.1', '[::1]', '::1'], true);
    }

    public static function normalizeUtm(string $value): ?string
    {
        $v = (string) preg_replace('/\p{Mn}/u', '', (string) Normalizer::normalize(trim($value), Normalizer::FORM_D));
        $v = strtolower((string) preg_replace('/\s+/u', '-', $v));

        return preg_match('/^[A-Za-z0-9_.+-]{1,100}$/D', $v) ? $v : null;
    }

    public static function sanitizeValue(string $key, mixed $raw): ?string
    {
        if (! is_string($raw)) {
            return null;
        }
        $value = trim($raw);
        if ($value === '') {
            return null;
        }
        if (in_array($key, self::UTM_KEYS, true)) {
            return self::normalizeUtm($value);
        }
        if (in_array($key, self::CLICK_KEYS, true)) {
            return preg_match('/^[A-Za-z0-9_-]{1,512}$/D', $value) ? $value : null;
        }
        if (in_array($key, self::CODE_KEYS, true)) {
            $code = strtoupper($value);

            return preg_match('/^[A-Z0-9][A-Z0-9_-]{2,29}$/D', $code) ? $code : null;
        }

        return match ($key) {
            'lp' => preg_match('#^/[A-Za-z0-9/_.~%-]{0,299}$#D', $value) ? $value : null,
            'src' => self::domain($value),
            'ts' => preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/D', $value) && strtotime($value) !== false ? $value : null,
            default => null,
        };
    }

    private static function domain(string $value): ?string
    {
        $domain = (string) preg_replace('/^www\./', '', strtolower($value));
        $ok = strlen($domain) <= 253 && preg_match('/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/D', $domain);

        return $ok && ! self::isOwnDomain($domain) ? $domain : null;
    }

    /**
     * Só as chaves conhecidas, com valores válidos.
     *
     * @param  array<string, mixed>|null  $input
     * @return array<string, string>
     */
    public static function sanitize(?array $input): array
    {
        $out = [];
        foreach (self::keys() as $key) {
            $value = self::sanitizeValue($key, $input[$key] ?? null);
            if ($value !== null) {
                $out[$key] = $value;
            }
        }

        return $out;
    }

    /** @param  array<string, string>  $origin */
    public static function clickType(array $origin): ?string
    {
        foreach (self::CLICK_KEYS as $key) {
            if (isset($origin[$key])) {
                return $key;
            }
        }

        return null;
    }

    /**
     * Colunas de "TenantAttribution" a partir da origem saneada.
     *
     * @param  array<string, string>  $origin
     * @return array<string, mixed>
     */
    public static function columns(array $origin): array
    {
        $row = [];
        foreach (self::COLUMNS as $key => $column) {
            if (isset($origin[$key])) {
                $row[$column] = $key === 'ts' ? Carbon::parse($origin[$key])->utc() : $origin[$key];
            }
        }

        return $row;
    }
}
