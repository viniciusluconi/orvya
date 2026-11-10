<?php

namespace App\Core\Services;

use App\Core\Support\Crypto;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Google Maps das evidências de assinatura: endereço (Geocoding API) e minimapa (Maps Static API)
 * da localização informada pelo navegador de quem assinou. Chave: variável GOOGLE_MAPS_API_KEY >
 * GlobalSetting `maps.google` (cifrada com AES-GCM), configurada no Super Admin › Integrações.
 * Sem chave, o PDF traz só as coordenadas. As consultas nunca lançam.
 */
class GoogleMapsService
{
    public const GOOGLE_MAPS_SETTING_KEY = 'maps.google';

    private const TIMEOUT_S = 5;

    private const PNG_MAGIC = "\x89PNG\r\n\x1a\n";

    public function __construct(private SettingsService $settings) {}

    /** @param array{lat: float|int, lng: float|int} $p */
    public static function mapsUrl(array $p): string
    {
        return 'https://www.google.com/maps?q='.$p['lat'].','.$p['lng'];
    }

    /**
     * "Rua X, 123 - Bairro, Cidade/UF" a partir dos componentes da Geocoding API.
     *
     * @param array<string, mixed> $result
     */
    public static function compactAddress(array $result): ?string
    {
        $components = (array) ($result['address_components'] ?? []);
        $get = static function (string $type, bool $short = false) use ($components): ?string {
            foreach ($components as $c) {
                if (in_array($type, (array) ($c['types'] ?? []), true)) {
                    return $short ? ($c['short_name'] ?? null) : ($c['long_name'] ?? null);
                }
            }

            return null;
        };
        $filled = static fn (array $values) => array_values(array_filter($values, static fn ($v) => $v !== null && $v !== ''));
        $street = implode(', ', $filled([$get('route'), $get('street_number')]));
        $district = $get('sublocality_level_1') ?? $get('sublocality');
        $city = $get('administrative_area_level_2') ?? $get('locality');
        $uf = $get('administrative_area_level_1', true);
        $place = implode('/', $filled([$city, $uf]));
        $parts = $filled([implode(' - ', $filled([$street, $district])), $place]);
        if ($street !== '' && $place !== '') {
            return implode(', ', $parts);
        }
        $formatted = isset($result['formatted_address']) ? preg_replace('/, Brazil$|, Brasil$/D', '', (string) $result['formatted_address']) : '';
        if ($formatted !== '' && $formatted !== null) {
            return $formatted;
        }
        $joined = implode(', ', $parts);

        return $joined !== '' ? $joined : null;
    }

    /** @return array<string, mixed> */
    public function stored(): array
    {
        $value = $this->settings->get(self::GOOGLE_MAPS_SETTING_KEY, []);

        return is_array($value) ? $value : [];
    }

    /**
     * Chave ativa e recursos ligados, ou null quando a integração está desligada ou incompleta.
     *
     * @return array{apiKey: string, geocoding: bool, staticMaps: bool, source: string}|null
     */
    public function credentials(): ?array
    {
        $env = config('orvya.google.maps_api_key');
        if ($env) {
            return ['apiKey' => $env, 'geocoding' => true, 'staticMaps' => true, 'source' => 'env'];
        }
        $s = $this->stored();
        if (empty($s['enabled']) || empty($s['apiKeyEnc'])) {
            return null;
        }
        try {
            return ['apiKey' => Crypto::decrypt($s['apiKeyEnc']), 'geocoding' => ($s['geocoding'] ?? null) !== false, 'staticMaps' => ($s['staticMaps'] ?? null) !== false, 'source' => 'db'];
        } catch (Throwable) {
            Log::warning('Chave do Google Maps não pôde ser decifrada (ENCRYPTION_KEY trocada?).');

            return null;
        }
    }

    private function get(string $url): ?Response
    {
        try {
            $res = Http::timeout(self::TIMEOUT_S)->get($url);

            return $res->successful() ? $res : null;
        } catch (Throwable) {
            return null;
        }
    }

    /** Endereço resumido (Geocoding API, pt-BR). Nunca lança. @param array{lat: float|int, lng: float|int} $p */
    public function reverseGeocode(array $p, string $key): ?string
    {
        $body = $this->geocode($p, $key);
        if (($body['status'] ?? null) !== 'OK' || empty($body['results'])) {
            return null;
        }
        $address = self::compactAddress($body['results'][0]);

        return $address === null ? null : mb_substr($address, 0, 300);
    }

    /** @return array<string, mixed>|null */
    private function geocode(array $p, string $key): ?array
    {
        $res = $this->get('https://maps.googleapis.com/maps/api/geocode/json?latlng='.$p['lat'].','.$p['lng'].'&language=pt-BR&key='.rawurlencode($key));
        try {
            $json = $res?->json();

            return is_array($json) ? $json : null;
        } catch (Throwable) {
            return null;
        }
    }

    /** Minimapa 240×160 (escala 2) em tons de cinza, com marcador preto, em PNG (Maps Static API). Nunca lança. @param array{lat: float|int, lng: float|int} $p */
    public function staticMap(array $p, string $key): ?string
    {
        $pos = $p['lat'].','.$p['lng'];
        $res = $this->get("https://maps.googleapis.com/maps/api/staticmap?center=$pos&zoom=16&size=240x160&scale=2&format=png&style=saturation:-100&markers=color:black%7C$pos&key=".rawurlencode($key));
        try {
            $buffer = $res?->body();

            return $buffer !== null && strlen($buffer) < 2 * 1024 * 1024 && str_starts_with($buffer, self::PNG_MAGIC) ? $buffer : null;
        } catch (Throwable) {
            return null;
        }
    }

    /** Endereço e minimapa conforme os recursos ligados; vazio sem chave. Nunca lança. @param array{lat: float|int, lng: float|int} $p @return array{address?: string, map?: string} */
    public function enrich(array $p): array
    {
        $c = $this->credentials();
        if (! $c) {
            return [];
        }
        $address = $c['geocoding'] ? $this->reverseGeocode($p, $c['apiKey']) : null;
        $map = $c['staticMaps'] ? $this->staticMap($p, $c['apiKey']) : null;

        return array_filter(['address' => $address, 'map' => $map], static fn ($v) => $v !== null);
    }

    /**
     * Consulta a Praça da Sé (São Paulo) com os recursos ligados e diz qual API recusou a chave.
     *
     * @param array{apiKey: string, geocoding: bool, staticMaps: bool} $c
     * @return array{ok: bool, error?: string, code?: string, address?: ?string}
     */
    public function test(array $c): array
    {
        $p = ['lat' => -23.5503, 'lng' => -46.6339];
        $address = null;
        if ($c['geocoding']) {
            $body = $this->geocode($p, $c['apiKey']);
            if (($body['status'] ?? null) !== 'OK') {
                return ['ok' => false, 'code' => 'MAPS_GEOCODING_DENIED', 'error' => 'Geocoding API: '.($body['error_message'] ?? $body['status'] ?? 'sem resposta do Google')];
            }
            $address = self::compactAddress($body['results'][0]);
        }
        if ($c['staticMaps'] && ! $this->staticMap($p, $c['apiKey'])) {
            return ['ok' => false, 'code' => 'MAPS_STATIC_DENIED', 'error' => 'Maps Static API: o Google não devolveu a imagem. Ative a API e confira as restrições da chave.'];
        }

        return array_filter(['ok' => true, 'address' => $address], static fn ($v) => $v !== null);
    }
}
