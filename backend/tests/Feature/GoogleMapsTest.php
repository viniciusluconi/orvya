<?php

namespace Tests\Feature;

use App\Core\Services\GoogleMapsService;
use App\Core\Services\GoogleOidcService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class GoogleMapsTest extends TestCase
{
    private const KEY = 'AIzaSyTESTE-chave-do-google-maps-1234';

    private const PNG = "\x89PNG\r\n\x1a\n\0\0\0\0";

    protected function tearDown(): void
    {
        app(SettingsService::class)->set(GoogleMapsService::GOOGLE_MAPS_SETTING_KEY, new \stdClass);
        parent::tearDown();
    }

    private function simular(): void
    {
        Http::fake(static function (Request $request) {
            $ok = str_contains($request->url(), 'key='.rawurlencode(self::KEY));
            if (str_contains($request->url(), '/geocode/')) {
                return Http::response($ok
                    ? ['status' => 'OK', 'results' => [['address_components' => [['types' => ['route'], 'long_name' => 'Praça da Sé', 'short_name' => 'Praça da Sé'], ['types' => ['street_number'], 'long_name' => '1', 'short_name' => '1'], ['types' => ['administrative_area_level_2'], 'long_name' => 'São Paulo', 'short_name' => 'São Paulo'], ['types' => ['administrative_area_level_1'], 'long_name' => 'São Paulo', 'short_name' => 'SP']]]]]
                    : ['status' => 'REQUEST_DENIED', 'error_message' => 'The provided API key is invalid.'], 200);
            }

            return $ok ? Http::response(self::PNG, 200) : Http::response('denied', 403);
        });
    }

    private function configurar(array $extra = []): GoogleMapsService
    {
        app(SettingsService::class)->set(GoogleMapsService::GOOGLE_MAPS_SETTING_KEY, $extra + ['enabled' => true, 'apiKeyEnc' => Crypto::encrypt(self::KEY), 'keyLast4' => '1234', 'geocoding' => true, 'staticMaps' => true]);

        return app(GoogleMapsService::class);
    }

    public function test_enrich_traz_endereco_e_minimapa_conforme_os_recursos_ligados(): void
    {
        $this->simular();
        $maps = $this->configurar();
        $ponto = ['lat' => -23.5503, 'lng' => -46.6339];
        $this->assertSame(['address' => 'Praça da Sé, 1, São Paulo/SP', 'map' => self::PNG], $maps->enrich($ponto));
        $sem = $this->configurar(['staticMaps' => false]);
        $this->assertArrayNotHasKey('map', $sem->enrich($ponto));
        $this->assertSame('Praça da Sé, 1, São Paulo/SP', $sem->enrich($ponto)['address']);
        app(SettingsService::class)->set(GoogleMapsService::GOOGLE_MAPS_SETTING_KEY, new \stdClass);
        $this->assertSame([], app(GoogleMapsService::class)->enrich($ponto));
    }

    public function test_diagnostico_informa_qual_api_recusou_a_chave(): void
    {
        $this->simular();
        $maps = app(GoogleMapsService::class);
        $this->assertSame(['ok' => true, 'address' => 'Praça da Sé, 1, São Paulo/SP'], $maps->test(['apiKey' => self::KEY, 'geocoding' => true, 'staticMaps' => true]));
        $denied = $maps->test(['apiKey' => 'chave-errada', 'geocoding' => true, 'staticMaps' => true]);
        $this->assertSame('MAPS_GEOCODING_DENIED', $denied['code']);
        $this->assertSame('Geocoding API: The provided API key is invalid.', $denied['error']);
        $static = $maps->test(['apiKey' => 'chave-errada', 'geocoding' => false, 'staticMaps' => true]);
        $this->assertSame('MAPS_STATIC_DENIED', $static['code']);
    }

    public function test_consultas_nunca_lancam(): void
    {
        Http::fake(static fn () => throw new ConnectionException('sem rede'));
        $maps = app(GoogleMapsService::class);
        $this->assertNull($maps->reverseGeocode(['lat' => 0, 'lng' => 0], self::KEY));
        $this->assertNull($maps->staticMap(['lat' => 0, 'lng' => 0], self::KEY));
        Http::fake(['*' => Http::response('<html>nao e png</html>', 200)]);
    }

    public function test_compact_address_e_url(): void
    {
        $this->assertSame('https://www.google.com/maps?q=-23.5,-46.6', GoogleMapsService::mapsUrl(['lat' => -23.5, 'lng' => -46.6]));
        $this->assertSame('Avenida Paulista, 1000 - Bela Vista, São Paulo/SP', GoogleMapsService::compactAddress(['address_components' => [
            ['types' => ['route'], 'long_name' => 'Avenida Paulista', 'short_name' => 'Av. Paulista'], ['types' => ['street_number'], 'long_name' => '1000', 'short_name' => '1000'],
            ['types' => ['sublocality_level_1'], 'long_name' => 'Bela Vista', 'short_name' => 'Bela Vista'], ['types' => ['locality'], 'long_name' => 'São Paulo', 'short_name' => 'SP'],
            ['types' => ['administrative_area_level_1'], 'long_name' => 'São Paulo', 'short_name' => 'SP'],
        ]]));
        $this->assertSame('Rua X, Brasília - DF', GoogleMapsService::compactAddress(['formatted_address' => 'Rua X, Brasília - DF, Brasil', 'address_components' => [['types' => ['route'], 'long_name' => 'Rua X', 'short_name' => 'R. X']]]));
        $this->assertNull(GoogleMapsService::compactAddress([]));
    }

    public function test_diagnostico_das_credenciais_do_google(): void
    {
        $service = app(GoogleOidcService::class);
        foreach ([['invalid_grant', 400, ['ok' => true]], ['invalid_client', 401, 'GOOGLE_INVALID_CLIENT'], ['unauthorized_client', 400, 'GOOGLE_INVALID_CLIENT'], ['redirect_uri_mismatch', 400, 'GOOGLE_REDIRECT_MISMATCH'], ['outro', 500, 'GOOGLE_ERROR']] as [$error, $status, $expected]) {
            Http::fake([GoogleOidcService::GOOGLE_TOKEN_URL => Http::response(['error' => $error], $status)]);
            $result = $service->testCredentials(['clientId' => 'a', 'clientSecret' => 'b']);
            if (is_array($expected)) {
                $this->assertSame($expected, $result);
            } else {
                $this->assertSame($expected, $result['code'], $error);
                $this->assertFalse($result['ok']);
            }
            Http::swap(new \Illuminate\Http\Client\Factory);
        }
        Http::fake([GoogleOidcService::GOOGLE_TOKEN_URL => static fn () => throw new ConnectionException('sem rede')]);
        $this->assertSame('GOOGLE_NETWORK', $service->testCredentials(['clientId' => 'a', 'clientSecret' => 'b'])['code']);
    }

    public function test_credenciais_de_ambiente_prevalecem_e_segredo_invalido_desliga(): void
    {
        $service = app(GoogleOidcService::class);
        app(SettingsService::class)->set(GoogleOidcService::GOOGLE_SETTING_KEY, ['enabled' => true, 'clientId' => 'db.apps.googleusercontent.com', 'clientSecretEnc' => 'v1:lixo:lixo:lixo']);
        try {
            $this->assertNull($service->credentials());
            $this->assertFalse($service->enabled());
            config(['orvya.google.client_id' => 'env-id', 'orvya.google.client_secret' => 'env-secret']);
            $this->assertSame(['clientId' => 'env-id', 'clientSecret' => 'env-secret', 'source' => 'env'], $service->credentials());
            $url = $service->authorizationUrl($service->credentials(), ['state' => 's', 'nonce' => 'n', 'challenge' => 'c', 'loginHint' => 'a@b.co']);
            $this->assertStringStartsWith(GoogleOidcService::GOOGLE_AUTH_URL.'?', $url);
            $this->assertStringContainsString('login_hint=a%40b.co', $url);
            $this->assertStringContainsString('include_granted_scopes=false', $url);
            ['verifier' => $verifier, 'challenge' => $challenge] = $service->pkce();
            $this->assertGreaterThanOrEqual(43, strlen($verifier));
            $this->assertSame(rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '='), $challenge);
        } finally {
            app(SettingsService::class)->set(GoogleOidcService::GOOGLE_SETTING_KEY, new \stdClass);
        }
    }
}
