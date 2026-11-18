<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Modules\PublicTools\OabPreviewService;
use App\Modules\PublicTools\ProofOfWork;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Busca pública "Veja seus processos pela OAB", pedida pelo servidor do site (rotas `/public/site/oab-preview*`, com a
 * chave do site): desligada por padrão, protegida por prova de trabalho de uso único e por limites, consulta o DJEN pelo
 * engine em baixa prioridade e guarda só as contagens por 24 h.
 */
class PublicOabPreviewTest extends TestCase
{
    private const KEY = 'chave-do-site-de-teste-0123456789';

    /** Cabeçalhos que o servidor do site manda. */
    private const SITE = ['X-Site-Key' => self::KEY];

    protected function setUp(): void
    {
        parent::setUp();
        config()->set('brand.site_api_key', self::KEY);
    }

    private function ligar(bool $on): void
    {
        $settings = app(SettingsService::class);
        $settings->set('public.tools', ['oabPreviewEnabled' => $on, 'oabPreviewDailyCap' => 300]);
        $settings->invalidate('public.tools');
    }

    protected function tearDown(): void
    {
        $this->ligar(false);
        parent::tearDown();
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

    public function test_desligada_por_padrao(): void
    {
        $this->ligar(false);
        $guest = AcessoAgent::guest($this);
        $guest->get('/public/site/oab-preview/challenge', self::SITE)->assertStatus(503)->assertJsonPath('error.code', 'TOOL_DISABLED');
        $guest->post('/public/site/oab-preview', ['oab' => '123', 'uf' => 'PR', 'altcha' => str_repeat('x', 20)], self::SITE, false)->assertStatus(503);
    }

    public function test_conta_publicacoes_e_processos_com_desafio_de_uso_unico_e_cache(): void
    {
        $this->ligar(true);
        $oab = (string) random_int(1000000, 9999999);
        $calls = [];
        Http::fake(function (ClientRequest $request) use (&$calls) {
            $calls[] = $request;

            return Http::response(['result' => ['publications' => 37, 'matters' => 12, 'complete' => true, 'pagesRead' => 1]]);
        });
        $guest = AcessoAgent::guest($this);
        $challenge = $guest->get('/public/site/oab-preview/challenge', self::SITE)->assertOk()->json();
        $this->assertSame(['algorithm', 'challenge', 'salt', 'maxnumber', 'signature'], array_keys($challenge));
        $solution = self::solve($challenge);
        $queued = $guest->post('/public/site/oab-preview', ['oab' => $oab, 'uf' => 'pr', 'altcha' => $solution], self::SITE, false);
        $queued->assertStatus(202)->assertJsonPath('status', 'queued');
        $id = (string) $queued->json('id');
        $this->assertSame('queued', $guest->get("/public/site/oab-preview/$id", self::SITE)->assertOk()->json('status'));
        // A mesma solução não vale de novo.
        $guest->post('/public/site/oab-preview', ['oab' => $oab, 'uf' => 'PR', 'altcha' => $solution], self::SITE, false)->assertStatus(403)->assertJsonPath('error.code', 'CHALLENGE_FAILED');

        app(OabPreviewService::class)->run($id, $oab, 'PR');
        $done = $guest->get("/public/site/oab-preview/$id", self::SITE)->assertOk();
        $this->assertSame(['done', 37, 12], [$done->json('status'), $done->json('publications'), $done->json('matters')]);
        $body = json_decode($calls[0]->body(), true);
        $this->assertSame([$oab, 'PR', 20], [$body['oabNumber'], $body['uf'], $body['maxPages']]);
        $this->assertStringEndsWith('/v1/court/publications/oabPreview', $calls[0]->url());

        // Nas próximas 24 h, a mesma OAB responde do cache, sem nova consulta.
        $cached = $guest->post('/public/site/oab-preview', ['oab' => $oab, 'uf' => 'PR', 'altcha' => self::solve($guest->get('/public/site/oab-preview/challenge', self::SITE)->json())], self::SITE, false);
        $cached->assertOk();
        $this->assertSame(['done', true, 37], [$cached->json('status'), $cached->json('cached'), $cached->json('publications')]);
        $this->assertCount(1, $calls);
    }

    public function test_desafio_vencido_ou_adulterado_e_recusado(): void
    {
        $this->ligar(true);
        $vencido = ProofOfWork::create(5, time() - 3600);
        $guest = AcessoAgent::guest($this);
        $guest->post('/public/site/oab-preview', ['oab' => '123', 'uf' => 'PR', 'altcha' => base64_encode(json_encode(['algorithm' => 'SHA-256', 'challenge' => $vencido['challenge'], 'number' => 5, 'salt' => $vencido['salt'], 'signature' => $vencido['signature']]))], self::SITE, false)->assertStatus(403);
        $novo = ProofOfWork::create(7);
        $guest->post('/public/site/oab-preview', ['oab' => '123', 'uf' => 'PR', 'altcha' => base64_encode(json_encode(['algorithm' => 'SHA-256', 'challenge' => $novo['challenge'], 'number' => 7, 'salt' => $novo['salt'], 'signature' => str_repeat('0', 64)]))], self::SITE, false)->assertStatus(403);
        $guest->post('/public/site/oab-preview', ['oab' => '12a', 'uf' => 'XX', 'altcha' => str_repeat('x', 20)], self::SITE, false)->assertStatus(422);
    }
}
