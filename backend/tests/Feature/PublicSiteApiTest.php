<?php

namespace Tests\Feature;

use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Models\SiteHitDaily;
use App\Modules\Support\SupportSettings;
use Tests\TestCase;

/**
 * API do site externo (módulo PublicSite): `GET /public/site` aberta, com marca, endereços, planos e ferramentas; as
 * rotas `/public/site/*` exigem a chave do site e usam o IP e o navegador do visitante repassados pelo servidor dele.
 */
class PublicSiteApiTest extends TestCase
{
    private const KEY = 'chave-do-site-de-teste-0123456789';

    private const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

    /** Navegador do servidor do site (cliente HTTP), que o filtro de robôs recusaria. */
    private const SERVER_AGENT = 'curl/8.5.0';

    protected function setUp(): void
    {
        parent::setUp();
        config()->set('brand.site_api_key', self::KEY);
    }

    protected function tearDown(): void
    {
        $this->ligarOab(false);
        parent::tearDown();
    }

    private function ligarOab(bool $on): void
    {
        $settings = app(SettingsService::class);
        $settings->set('public.tools', ['oabPreviewEnabled' => $on, 'oabPreviewDailyCap' => 300]);
        $settings->invalidate('public.tools');
    }

    /** Cabeçalhos que o servidor do site manda. */
    private static function site(array $extra = []): array
    {
        return ['X-Site-Key' => self::KEY, 'User-Agent' => self::SERVER_AGENT] + $extra;
    }

    /** Guarda as chaves de limite pedidas (nos testes, o limite por IP não conta e não diria qual IP foi usado). */
    private function espiarLimites(): RateLimitService
    {
        $spy = new class extends RateLimitService
        {
            /** @var list<string> */
            public array $keys = [];

            public function hit(string $key, int $max, int $windowSec): int
            {
                $this->keys[] = $key;

                return 0;
            }
        };
        $this->app->instance(RateLimitService::class, $spy);

        return $spy;
    }

    /** Resolve o desafio como o navegador faz. */
    private static function solve(array $c): string
    {
        for ($n = 0; $n <= $c['maxnumber']; $n++) {
            if (hash('sha256', $c['salt'].$n) === $c['challenge']) {
                return base64_encode(json_encode(['algorithm' => 'SHA-256', 'challenge' => $c['challenge'], 'number' => $n, 'salt' => $c['salt'], 'signature' => $c['signature']]));
            }
        }
        self::fail('desafio sem solução');
    }

    public function test_site_aberto_com_marca_links_planos_e_ferramentas(): void
    {
        $this->ligarOab(false);
        // Sem cookie nem chave, como um servidor chamaria.
        $res = $this->call('GET', '/api/v1/public/site', [], [], [], ['HTTP_ACCEPT' => 'application/json']);
        $res->assertOk();
        $this->assertStringContainsString('public', (string) $res->headers->get('Cache-Control'));
        $this->assertStringContainsString('max-age=60', (string) $res->headers->get('Cache-Control'));
        $this->assertSame([], $res->headers->getCookies(), 'resposta em cache público não leva cookie');

        $body = $res->json();
        $this->assertSame(['version', 'generatedAt', 'brand', 'links', 'plans', 'tools', 'chat'], array_keys($body));
        $this->assertSame(1, $body['version']);
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/', $body['generatedAt']);
        $this->assertSame([
            'name' => 'Orvya',
            'company' => 'Orvya Digital Ltda.',
            'companyId' => '69.553.603/0001-17',
            'address' => ['street' => 'Rua Cuiabá, 4624, Centro', 'city' => 'Cascavel', 'region' => 'PR', 'postalCode' => '85805-025'],
            'supportEmail' => 'suporte@orvya.net',
            'contactEmail' => 'contato@orvya.net',
            'instagram' => 'https://www.instagram.com/orvyabr',
            'instagramHandle' => '@orvyabr',
            'youtube' => 'https://www.youtube.com/@orvyabr',
        ], $body['brand']);
        $site = (string) config('brand.links.site');
        $this->assertSame([
            'site' => $site,
            'app' => (string) config('brand.links.app'),
            'helpCenter' => $site.'/ajuda',
            'terms' => $site.'/termos',
            'privacy' => $site.'/privacidade',
        ], $body['links']);
        $this->assertSame(['oabPreview' => false], $body['tools']);
        // Chat do site: desligado por padrão, com o horário da equipe em texto (o resto dele está em SupportSiteChatTest).
        $this->assertSame(['enabled' => false, 'hours' => app(SupportSettings::class)->hours(), 'assistant' => false], $body['chat']);

        // O mesmo catálogo de GET /plans.
        $plans = AcessoAgent::guest($this)->get('/plans')->assertOk()->json();
        $this->assertNotEmpty($plans);
        $this->assertSame($plans, $body['plans']);

        $this->ligarOab(true);
        $this->assertTrue(AcessoAgent::guest($this)->get('/public/site')->assertOk()->json('tools.oabPreview'));
    }

    public function test_sem_chave_configurada_as_rotas_do_site_respondem_503(): void
    {
        config()->set('brand.site_api_key', null);
        $guest = AcessoAgent::guest($this);
        $guest->post('/public/site/hits', ['kind' => 'view', 'path' => '/'], self::site(), false)
            ->assertStatus(503)->assertJsonPath('error.code', 'SITE_NOT_CONFIGURED')->assertJsonPath('error.message', 'Integração do site não configurada.');
        $guest->get('/public/site/oab-preview/challenge', self::site())->assertStatus(503)->assertJsonPath('error.code', 'SITE_NOT_CONFIGURED');
        // A rota aberta não depende da chave.
        $guest->get('/public/site')->assertOk();
    }

    public function test_chave_ausente_ou_errada_responde_401(): void
    {
        $guest = AcessoAgent::guest($this);
        $hit = ['kind' => 'view', 'path' => '/'];
        $guest->post('/public/site/hits', $hit, ['User-Agent' => self::SERVER_AGENT], false)
            ->assertStatus(401)->assertJsonPath('error.code', 'SITE_KEY_INVALID')->assertJsonPath('error.message', 'Chave do site inválida.');
        $guest->post('/public/site/hits', $hit, ['X-Site-Key' => self::KEY.'x'], false)->assertStatus(401);
        $guest->post('/public/site/hits', $hit, ['X-Site-Key' => ''], false)->assertStatus(401);
        $guest->get('/public/site/oab-preview/challenge', ['X-Site-Key' => 'errada'])->assertStatus(401);
        $guest->post('/public/site/oab-preview', ['oab' => '123', 'uf' => 'PR', 'altcha' => str_repeat('x', 20)], ['X-Site-Key' => 'errada'], false)->assertStatus(401);
        $guest->get('/public/site/oab-preview/'.str_repeat('a', 24), ['X-Site-Key' => 'errada'])->assertStatus(401);
    }

    public function test_visita_conta_pelo_navegador_do_visitante_e_nao_pelo_do_servidor(): void
    {
        $path = '/teste-site-'.self::uid();
        $guest = AcessoAgent::guest($this);
        // O servidor do site é um cliente HTTP ("curl"), mas quem conta é o navegador repassado.
        $guest->post('/public/site/hits', ['kind' => 'view', 'path' => $path, 'utm_source' => 'google'], self::site(['X-Visitor-Agent' => self::BROWSER, 'X-Visitor-Ip' => '203.0.113.7']), false)->assertStatus(204);
        $guest->post('/public/site/hits', ['kind' => 'cta', 'path' => $path, 'button' => 'home-oab'], self::site(['X-Visitor-Agent' => self::BROWSER]), false)->assertStatus(204);
        // Robô no navegador do visitante, ou visitante sem navegador informado: 204, sem contar.
        $guest->post('/public/site/hits', ['kind' => 'view', 'path' => $path], self::site(['X-Visitor-Agent' => 'Googlebot/2.1 (+http://www.google.com/bot.html)']), false)->assertStatus(204);
        $guest->post('/public/site/hits', ['kind' => 'view', 'path' => $path], ['X-Site-Key' => self::KEY, 'User-Agent' => self::BROWSER], false)->assertStatus(204);
        $guest->post('/public/site/hits', ['kind' => 'outro', 'path' => $path], self::site(['X-Visitor-Agent' => self::BROWSER]), false)->assertStatus(422);

        $rows = SiteHitDaily::admin()->where('path', $path)->get()->keyBy('kind');
        $this->assertSame(1, (int) $rows['view']->count);
        $this->assertSame('google', $rows['view']->utmSource);
        $this->assertSame(['home-oab', 1], [$rows['cta']->button, (int) $rows['cta']->count]);
    }

    public function test_limite_da_medicao_usa_o_ip_do_visitante(): void
    {
        $spy = $this->espiarLimites();
        $guest = AcessoAgent::guest($this);
        $path = '/teste-ip-'.self::uid();
        foreach (['203.0.113.7', '198.51.100.9', '2001:db8::1', 'nao-e-um-ip', ''] as $ip) {
            $guest->post('/public/site/hits', ['kind' => 'view', 'path' => $path], self::site(['X-Visitor-Agent' => self::BROWSER, 'X-Visitor-Ip' => $ip]), false)->assertStatus(204);
        }
        $keys = array_values(array_filter($spy->keys, static fn ($k) => str_starts_with($k, 'site-hits:')));
        // Cada visitante no próprio contador; IP inválido ou ausente fica com o da conexão.
        $this->assertSame(['site-hits:ip:203.0.113.7', 'site-hits:ip:198.51.100.9', 'site-hits:ip:2001:db8::1', 'site-hits:ip:127.0.0.1', 'site-hits:ip:127.0.0.1'], $keys);
        $this->assertSame(5, (int) SiteHitDaily::admin()->where('path', $path)->where('kind', 'view')->value('count'));
    }

    public function test_rotas_abertas_do_site_antigo_nao_existem_mais(): void
    {
        $this->ligarOab(true);
        $guest = AcessoAgent::guest($this);
        // O site saiu do app: medição e busca pela OAB só pelas rotas com a chave.
        $guest->post('/public/hits', ['kind' => 'view', 'path' => '/'], ['User-Agent' => self::BROWSER], false)->assertStatus(404);
        $guest->get('/public/oab-preview/challenge')->assertStatus(404);
        $guest->post('/public/oab-preview', ['oab' => '123', 'uf' => 'PR', 'altcha' => str_repeat('x', 20)], [], false)->assertStatus(404);
        $guest->get('/public/oab-preview/'.str_repeat('a', 24))->assertStatus(404);
    }

    public function test_busca_pela_oab_desligada_responde_503(): void
    {
        $this->ligarOab(false);
        $guest = AcessoAgent::guest($this);
        $body = ['oab' => '123', 'uf' => 'PR', 'altcha' => str_repeat('x', 20)];
        $site = $guest->get('/public/site/oab-preview/challenge', self::site())->assertStatus(503);
        $this->assertSame(['TOOL_DISABLED', 'A busca pela OAB estará disponível em breve.'], [$site->json('error.code'), $site->json('error.message')]);
        $guest->post('/public/site/oab-preview', $body, self::site(), false)->assertStatus(503)->assertJsonPath('error.code', 'TOOL_DISABLED');
        $guest->get('/public/site/oab-preview/curto', self::site())->assertStatus(404);
    }

    public function test_busca_pela_oab_ligada_limita_pelo_ip_do_visitante(): void
    {
        $this->ligarOab(true);
        $spy = $this->espiarLimites();
        $guest = AcessoAgent::guest($this);
        $challenge = $guest->get('/public/site/oab-preview/challenge', self::site())->assertOk()->json();
        $this->assertSame(['algorithm', 'challenge', 'salt', 'maxnumber', 'signature'], array_keys($challenge));
        $oab = (string) random_int(1000000, 9999999);
        $queued = $guest->post('/public/site/oab-preview', ['oab' => $oab, 'uf' => 'pr', 'altcha' => self::solve($challenge)], self::site(['X-Visitor-Ip' => '203.0.113.50']), false);
        $queued->assertStatus(202)->assertJsonPath('status', 'queued');
        $this->assertContains('oab-preview:ip:203.0.113.50', $spy->keys);
        $this->assertSame('queued', $guest->get('/public/site/oab-preview/'.$queued->json('id'), self::site())->assertOk()->json('status'));
    }
}
