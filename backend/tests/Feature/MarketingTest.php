<?php

namespace Tests\Feature;

use App\Core\Database\Cuid;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use App\Models\Coupon;
use App\Models\MarketingConversion;
use App\Models\MarketingSpend;
use App\Models\SiteHitDaily;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;
use App\Modules\Marketing\AcquisitionReportService;
use App\Modules\Marketing\ConversionSettings;
use App\Modules\Marketing\ConversionsService;
use App\Modules\Marketing\MarketingEvents;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Tests\TestCase;

/**
 * Medição da origem sem cookie (módulo Marketing): visitas e cliques do site somados por dia, marcos do funil gravados
 * uma vez, o relatório de aquisição do Super Admin com o gasto por canal e a oposição de cada pessoa.
 */
class MarketingTest extends TestCase
{
    private const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

    /** Dia isolado para cada rodada: o banco de testes não é recriado entre as rodadas. */
    private static function isolatedDay(): Carbon
    {
        return Carbon::create(2001, 1, 1, 12, 0, 0, 'UTC')->addDays(random_int(0, 7000));
    }

    /** Visita ou clique repassado pelo servidor do site (rota com a chave), com o navegador do visitante. */
    private function hit(array $body, string $userAgent = self::BROWSER)
    {
        config()->set('brand.site_api_key', 'chave-do-site-de-teste-0123456789');

        return AcessoAgent::guest($this)->post('/public/site/hits', $body, ['X-Site-Key' => 'chave-do-site-de-teste-0123456789', 'X-Visitor-Agent' => $userAgent], false);
    }

    public function test_visitas_e_cliques_sao_somados_por_dia_sem_robos_nem_areas_do_app(): void
    {
        $path = '/teste-'.self::uid();
        $this->hit(['kind' => 'view', 'path' => $path, 'utm_source' => 'Google', 'utm_medium' => 'cpc', 'utm_campaign' => 'Software Jurídico', 'click' => 'gclid', 'ref' => 'www.google.com'])->assertStatus(204);
        $this->hit(['kind' => 'view', 'path' => $path.'/', 'utm_source' => 'google', 'utm_medium' => 'cpc', 'utm_campaign' => 'software-juridico', 'click' => 'gclid', 'ref' => 'google.com'])->assertStatus(204);
        $this->hit(['kind' => 'cta', 'path' => $path, 'button' => 'home-oab'])->assertStatus(204);
        // Robô, prévia de link e área do app respondem 204, mas não contam.
        $this->hit(['kind' => 'view', 'path' => $path], 'Googlebot/2.1 (+http://www.google.com/bot.html)')->assertStatus(204);
        $this->hit(['kind' => 'view', 'path' => $path], 'WhatsApp/2.23.20.0 A')->assertStatus(204);
        $this->hit(['kind' => 'view', 'path' => '/app/workspace'])->assertStatus(204);
        $this->hit(['kind' => 'outro', 'path' => $path])->assertStatus(422);

        $rows = SiteHitDaily::admin()->where('path', $path)->get()->keyBy('kind');
        $this->assertSame(2, (int) $rows['view']->count);
        $this->assertSame(['google', 'cpc', 'software-juridico', 'gclid', 'google.com'], [$rows['view']->utmSource, $rows['view']->utmMedium, $rows['view']->utmCampaign, $rows['view']->clickType, $rows['view']->referrerDomain]);
        $this->assertSame(['home-oab', 1], [$rows['cta']->button, (int) $rows['cta']->count]);
        $this->assertSame(0, SiteHitDaily::admin()->where('path', '/app/workspace')->count(), 'uso do app não é visita do site');
    }

    public function test_marcos_do_funil_valem_so_na_primeira_vez(): void
    {
        $tenantId = $this->createTenantWithOwner()['tenant']->id;
        $first = Carbon::parse('2026-11-18T10:00:00Z');
        MarketingEvents::publicationTreated($tenantId, $first);
        MarketingEvents::publicationTreated($tenantId, $first->copy()->addDay());
        MarketingEvents::imported($tenantId, 12);
        MarketingEvents::imported($tenantId, 30);
        MarketingEvents::invoicePaid($tenantId, 'fatura-1', 11900, $first->copy()->addDays(5), true);
        MarketingEvents::invoicePaid($tenantId, 'fatura-2', 11900, $first->copy()->addDays(35), false);
        $a = TenantAttribution::admin()->where('tenantId', $tenantId)->firstOrFail();
        $this->assertSame('2026-11-18T10:00:00', $a->firstTreatedAt->utc()->format('Y-m-d\TH:i:s'));
        $this->assertSame(12, $a->importedMatters);
        $this->assertSame(['2026-11-23', 11900], [$a->firstPaidAt->utc()->format('Y-m-d'), (int) $a->firstPaidCents]);
    }

    public function test_relatorio_de_aquisicao_com_funil_gasto_custo_por_cliente_e_csv(): void
    {
        $sa = $this->createSuperAdmin();
        $day = self::isolatedDay();
        $source = 'teste-'.strtolower(self::uid());
        $iso = $day->format('Y-m-d');
        $paidTenant = $this->createTenantWithOwner()['tenant']->id;
        $trialTenant = $this->createTenantWithOwner()['tenant']->id;
        TenantAttribution::admin()->create(['id' => Cuid::generate(), 'tenantId' => $paidTenant, 'utmSource' => $source, 'utmMedium' => 'cpc', 'gclid' => 'TESTE', 'landingPage' => '/recursos/publicacoes', 'signupAt' => $day, 'trialStartedAt' => $day, 'importedAt' => $day, 'importedMatters' => 4, 'firstTreatedAt' => $day, 'firstPaidAt' => $day, 'firstPaidCents' => '21900']);
        TenantAttribution::admin()->create(['id' => Cuid::generate(), 'tenantId' => $trialTenant, 'utmSource' => $source, 'utmMedium' => 'cpc', 'gclid' => 'OUTRO', 'signupAt' => $day, 'trialStartedAt' => $day]);
        SiteHitDaily::admin()->insert(['day' => $iso, 'kind' => 'view', 'path' => '/recursos/publicacoes', 'utmSource' => $source, 'utmMedium' => 'cpc', 'clickType' => 'gclid', 'count' => 340]);
        // Eventos internos: o teste do segundo venceu sem pagamento, e o primeiro cancelou depois de pagar.
        app(AuditService::class)->log(['action' => 'tenant.trial.expired', 'entity' => 'Tenant', 'entityId' => $trialTenant, 'tenantId' => $trialTenant]);
        Tenant::admin()->where('id', $paidTenant)->update(['status' => 'CANCELED', 'canceledAt' => $day]);
        SiteHitDaily::admin()->insert(['day' => $iso, 'kind' => 'cta', 'path' => '/recursos/publicacoes', 'button' => 'hero-comece', 'utmSource' => $source, 'utmMedium' => 'cpc', 'clickType' => 'gclid', 'count' => 25]);

        $put = $sa['client']->put('/superadmin/acquisition/spend', ['month' => $day->format('Y-m'), 'channel' => 'GOOGLE_ADS', 'amount' => 500.5, 'notes' => 'Campanha de teste']);
        $put->assertOk();
        $this->assertSame(50050, $put->json('amountCents'));
        $sa['client']->put('/superadmin/acquisition/spend', ['month' => '2026-13', 'channel' => 'GOOGLE_ADS', 'amount' => 1])->assertStatus(422);

        $bySource = $sa['client']->get("/superadmin/acquisition?from=$iso&to=$iso&dimension=source")->assertOk();
        $row = collect($bySource->json('rows'))->firstWhere('key', $source);
        $this->assertSame([340, 25, 2, 2, 1, 1, 1, 21900], [$row['visits'], $row['clicks'], $row['signups'], $row['trials'], $row['imported'], $row['treated'], $row['paid'], $row['firstPaidCents']]);
        $this->assertSame([1, 1], [$row['trialExpired'], $row['canceled']]);

        $byChannel = $sa['client']->get("/superadmin/acquisition?from=$iso&to=$iso&dimension=channel")->assertOk();
        $google = collect($byChannel->json('rows'))->firstWhere('key', 'GOOGLE_ADS');
        $this->assertSame([2, 1, 50050, 50050], [$google['signups'], $google['paid'], $google['spendCents'], $google['costPerCustomerCents']]);
        $this->assertSame('Google Ads', $google['label']);

        $csv = $sa['client']->get("/superadmin/acquisition/export?from=$iso&to=$iso&dimension=source")->assertOk();
        $this->assertStringContainsString('Valor;Visitas;Cliques nos botões;Cadastros', (string) $csv->getContent());
        $this->assertStringContainsString("$source;340;25;2;2;0;1;1;1;219,00", (string) $csv->getContent());
        $this->assertStringContainsString('Testes vencidos sem pagamento;Cancelados', (string) $csv->getContent());

        $ficha = $sa['client']->get("/superadmin/tenants/$paidTenant/attribution")->assertOk();
        $this->assertSame(['TESTE', $source, 'gclid'], [$ficha->json('attribution.origin.gclid'), $ficha->json('attribution.origin.utm_source'), $ficha->json('attribution.clickType')]);
        $this->assertSame(4, $ficha->json('attribution.importedMatters'));
        $this->assertSame(404, $this->createTenantWithOwner()['client']->get('/superadmin/acquisition')->status(), 'quem não é da plataforma não vê o relatório');
        MarketingSpend::admin()->where('month', $day->format('Y-m').'-01')->delete();
    }

    public function test_canal_de_cada_origem(): void
    {
        $c = static fn (array $o) => AcquisitionReportService::channelOf($o);
        $this->assertSame('GOOGLE_ADS', $c(['gclid' => 'x']));
        $this->assertSame('MICROSOFT_ADS', $c(['msclkid' => 'x']));
        $this->assertSame('META_ADS', $c(['fbclid' => 'x', 'utmMedium' => 'paid']));
        $this->assertSame('SOCIAL', $c(['fbclid' => 'x']), 'o fbclid também vai nos links orgânicos da Meta');
        $this->assertSame('PARTNERS', $c(['partnerCode' => 'CAA-PR']));
        $this->assertSame('ORGANIC_SEARCH', $c(['referrerDomain' => 'google.com.br']));
        $this->assertSame('AI', $c(['referrerDomain' => 'chatgpt.com']));
        $this->assertSame('SOCIAL', $c(['utmSource' => 'instagram', 'utmMedium' => 'bio']));
        $this->assertSame('DIRECT', $c([]));
    }

    public function test_oposicao_a_medicao_de_anuncios_por_usuario(): void
    {
        $t = $this->createTenantWithOwner();
        $this->assertFalse($t['client']->get('/me/privacy')->assertOk()->json('adMeasurementOptOut'));
        $on = $t['client']->put('/me/privacy', ['adMeasurementOptOut' => true])->assertOk();
        $this->assertTrue($on->json('adMeasurementOptOut'));
        $this->assertNotNull($on->json('since'));
        $this->assertNotNull(User::admin()->where('id', $t['user']->id)->value('adMeasurementOptOutAt'));
        $this->assertFalse($t['client']->put('/me/privacy', ['adMeasurementOptOut' => false])->assertOk()->json('adMeasurementOptOut'));
        $this->assertNull(User::admin()->where('id', $t['user']->id)->value('adMeasurementOptOutAt'));
    }

    /** Liga destinos só durante o teste (a configuração é global e o banco de testes não é recriado). */
    private function comConversoes(array $config, callable $fn): void
    {
        $settings = app(SettingsService::class);
        $settings->set(ConversionSettings::KEY, $config);
        try {
            $fn();
        } finally {
            $settings->set(ConversionSettings::KEY, []);
            $settings->invalidate(ConversionSettings::KEY);
        }
    }

    /** Escritório com origem gravada (como no cadastro). @return array{tenantId: string, userId: string} */
    private function escritorioComOrigem(array $origin): array
    {
        $t = $this->createTenantWithOwner();
        TenantAttribution::admin()->create(['id' => Cuid::generate(), 'tenantId' => $t['tenant']->id, 'userId' => $t['user']->id, 'signupAt' => Carbon::now()] + $origin);

        return ['tenantId' => $t['tenant']->id, 'userId' => $t['user']->id];
    }

    public function test_com_os_destinos_desligados_cada_evento_gera_uma_linha_que_nunca_sai(): void
    {
        ['tenantId' => $tenantId] = $this->escritorioComOrigem(['gclid' => 'TESTE', 'fbclid' => 'FB123', 'msclkid' => 'MS1']);
        $conversions = app(ConversionsService::class);
        $first = $conversions->record($tenantId, 'pagamento_1', 'fatura-1', 11900, Carbon::now(), null);
        $again = $conversions->record($tenantId, 'pagamento_1', 'fatura-1', 11900, Carbon::now(), null);
        $this->assertCount(3, $first, 'Google, Meta e Microsoft');
        $this->assertSame([], $again, 'a mesma referência não cria outra linha');
        $this->assertSame(['DISABLED'], MarketingConversion::admin()->where('tenantId', $tenantId)->pluck('status')->unique()->values()->all());
        AcessoAgent::guest($this)->get('/marketing/conversions/google-ads.csv')->assertStatus(404);
    }

    public function test_google_ads_le_o_arquivo_com_usuario_e_senha_e_as_conversoes_dos_ultimos_90_dias(): void
    {
        app(RateLimitService::class)->resetPrefix('conversions-file:');
        ['tenantId' => $tenantId] = $this->escritorioComOrigem(['gclid' => 'GCLID-'.self::uid()]);
        $other = $this->escritorioComOrigem(['gclid' => 'GCLID-'.self::uid()]);
        $iphone = $this->escritorioComOrigem(['gbraid' => 'GBRAID-'.self::uid(), 'wbraid' => 'WBRAID-'.self::uid()]);
        $old = $this->escritorioComOrigem(['gclid' => 'GCLID-'.self::uid(), 'arrivedAt' => Carbon::now()->subDays(91)]);
        $this->comConversoes(['policyPublishedAt' => '2026-12-01', 'google' => ['enabled' => true, 'fileUser' => 'google', 'filePasswordHash' => password_hash('senha-do-arquivo-123', PASSWORD_DEFAULT)]], function () use ($tenantId, $other, $iphone, $old) {
            MarketingEvents::signup($tenantId, true);
            MarketingEvents::invoicePaid($other['tenantId'], 'fatura-'.self::uid(), 21900, Carbon::parse('2026-11-18T14:03:00Z'), true);
            MarketingEvents::signup($iphone['tenantId'], false);
            MarketingEvents::invoicePaid($old['tenantId'], 'fatura-'.self::uid(), 21900, Carbon::now(), false);
            $this->assertSame(['cadastro', 'teste_iniciado'], MarketingConversion::admin()->where('tenantId', $tenantId)->orderBy('event')->pluck('event')->all());
            $this->assertSame('PENDING', MarketingConversion::admin()->where('tenantId', $tenantId)->value('status'));
            $guest = AcessoAgent::guest($this);
            $guest->get('/marketing/conversions/google-ads.csv')->assertStatus(401);
            $guest->get('/marketing/conversions/google-ads.csv', ['Authorization' => 'Basic '.base64_encode('google:errada')])->assertStatus(401);
            $file = $guest->get('/marketing/conversions/google-ads.csv', ['Authorization' => 'Basic '.base64_encode('google:senha-do-arquivo-123')])->assertOk();
            $csv = (string) $file->getContent();
            // Só as colunas do modelo de importação de cliques do Google, nesta ordem.
            $this->assertStringStartsWith("Parameters:TimeZone=America/Sao_Paulo\r\nGoogle Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID\r\n", $csv);
            $gclid = TenantAttribution::admin()->where('tenantId', $tenantId)->value('gclid');
            $this->assertStringContainsString("\r\n$gclid,Orvya - Cadastro,", $csv);
            $this->assertStringContainsString("\r\n$gclid,Orvya - Início do teste,", $csv);
            $paid = TenantAttribution::admin()->where('tenantId', $other['tenantId'])->value('gclid');
            $this->assertStringContainsString("\r\n$paid,Orvya - Primeiro pagamento,2026-11-18 11:03:00,219.00,BRL,", $csv);
            $this->assertSame('SENT', MarketingConversion::admin()->where('tenantId', $tenantId)->value('status'), 'a primeira leitura marca como enviada');
            // Só com wbraid ou gbraid (iPhone): o modelo não tem coluna para eles; a linha fica na fila, com o motivo.
            $this->assertStringNotContainsString((string) TenantAttribution::admin()->where('tenantId', $iphone['tenantId'])->value('wbraid'), $csv);
            $braid = MarketingConversion::admin()->where('tenantId', $iphone['tenantId'])->where('destination', 'GOOGLE_ADS')->firstOrFail();
            $this->assertSame(['wbraid', 'PENDING', ConversionsService::BRAID_ONLY_NOTE], [$braid->clickKind, $braid->status, $braid->lastResponse]);
            // Clique com mais de 90 dias: fora do arquivo.
            $this->assertStringNotContainsString((string) TenantAttribution::admin()->where('tenantId', $old['tenantId'])->value('gclid'), $csv);
        });
    }

    public function test_meta_recebe_o_evento_com_hash_e_tenta_de_novo_quando_falha(): void
    {
        ['tenantId' => $tenantId, 'userId' => $userId] = $this->escritorioComOrigem(['fbclid' => 'FBCLID123', 'arrivedAt' => Carbon::parse('2026-11-18T14:03:00Z')]);
        $sent = [];
        Http::fake(function (ClientRequest $request) use (&$sent) {
            $sent[] = $request;

            return count($sent) === 1 ? Http::response(['error' => ['message' => 'indisponível']], 500) : Http::response(['events_received' => 1], 200);
        });
        $this->comConversoes(['policyPublishedAt' => '2026-12-01', 'meta' => ['enabled' => true, 'datasetId' => '123456789', 'tokenEnc' => Crypto::encrypt('token-meta')]], function () use ($tenantId, $userId, &$sent) {
            $rows = app(ConversionsService::class)->record($tenantId, 'pagamento_1', 'fatura-meta', 11900, Carbon::now(), null);
            $this->assertCount(1, $rows);
            $id = $rows[0]->id;
            try {
                app(ConversionsService::class)->deliverMeta($id);
                $this->fail('a falha da Meta devolve erro ao job, para nova tentativa');
            } catch (RuntimeException) {
            }
            $this->assertSame(['PENDING', 1], [MarketingConversion::admin()->where('id', $id)->value('status'), MarketingConversion::admin()->where('id', $id)->value('attempts')]);
            app(ConversionsService::class)->deliverMeta($id);
            $this->assertSame('SENT', MarketingConversion::admin()->where('id', $id)->value('status'));
            $body = json_decode($sent[1]->body(), true);
            $event = $body['data'][0];
            $email = strtolower(trim(User::admin()->where('id', $userId)->value('email')));
            $this->assertSame(['Purchase', $id, 119.0, 'BRL'], [$event['event_name'], $event['event_id'], (float) $event['custom_data']['value'], $event['custom_data']['currency']]);
            $this->assertSame([hash('sha256', $email)], $event['user_data']['em']);
            $this->assertSame('fb.1.'.Carbon::parse('2026-11-18T14:03:00Z')->getTimestampMs().'.FBCLID123', $event['user_data']['fbc']);
            $this->assertStringContainsString('/123456789/events?access_token=token-meta', $sent[1]->url());
        });
    }

    public function test_oposicao_plano_interno_e_quem_nao_veio_de_anuncio_ficam_fora_da_saida(): void
    {
        $semClique = $this->escritorioComOrigem(['utmSource' => 'instagram', 'utmMedium' => 'bio']);
        $this->assertSame([], app(ConversionsService::class)->record($semClique['tenantId'], 'cadastro', $semClique['tenantId'], null, Carbon::now()));
        $opositor = $this->escritorioComOrigem(['gclid' => 'TESTE']);
        User::admin()->where('id', $opositor['userId'])->update(['adMeasurementOptOutAt' => Carbon::now()]);
        $this->assertSame([], app(ConversionsService::class)->record($opositor['tenantId'], 'cadastro', $opositor['tenantId'], null, Carbon::now()));
        $this->assertSame(0, MarketingConversion::admin()->where('tenantId', $opositor['tenantId'])->count());
    }

    public function test_ligar_um_destino_exige_a_data_da_politica_publicada(): void
    {
        $sa = $this->createSuperAdmin();
        try {
            $sem = $sa['client']->put('/superadmin/integrations/ads-conversions', ['google' => ['enabled' => true, 'fileUser' => 'google', 'filePassword' => 'senha-do-arquivo-123']]);
            $this->assertSame(422, $sem->status(), $sem->getContent());
            $this->assertSame('policyPublishedAt', $sem->json('error.details.fieldErrors.0.path'));
            $ok = $sa['client']->put('/superadmin/integrations/ads-conversions', ['policyPublishedAt' => '2026-12-01', 'google' => ['enabled' => true, 'fileUser' => 'google', 'filePassword' => 'senha-do-arquivo-123'], 'meta' => ['enabled' => false, 'token' => 'segredo']]);
            $ok->assertOk();
            $this->assertTrue($ok->json('google.enabled'));
            $this->assertTrue($ok->json('meta.hasToken'));
            $this->assertStringNotContainsString('segredo', (string) $ok->getContent());
            $this->assertStringNotContainsString('senha-do-arquivo', (string) $ok->getContent());
        } finally {
            app(SettingsService::class)->set(ConversionSettings::KEY, []);
            app(SettingsService::class)->invalidate(ConversionSettings::KEY);
        }
    }

    public function test_convenio_com_cupom_aplicado_sozinho_no_checkout_de_quem_chegou_por_ele(): void
    {
        $sa = $this->createSuperAdmin();
        $code = 'CAA'.strtoupper(substr(self::uid(), 0, 6));
        $coupon = 'CUP'.strtoupper(substr(self::uid(), 0, 6));
        $sa['client']->post('/superadmin/partners', ['code' => $code, 'name' => 'CAA de teste', 'kind' => 'CAA', 'couponCode' => $coupon])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'couponCode');
        Coupon::admin()->create(['code' => $coupon, 'discountType' => 'PERCENT', 'discountValue' => '20.00', 'isActive' => true]);
        $created = $sa['client']->post('/superadmin/partners', ['code' => strtolower($code), 'name' => 'CAA de teste', 'kind' => 'CAA', 'couponCode' => $coupon, 'conditions' => '20% no primeiro ano.']);
        $created->assertStatus(201);
        $this->assertSame([$code, $coupon, true], [$created->json('code'), $created->json('couponCode'), $created->json('isActive')]);
        $sa['client']->post('/superadmin/partners', ['code' => $code, 'name' => 'Outra', 'kind' => 'OUTRO'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'code');
        $this->assertContains($code, array_column($sa['client']->get('/superadmin/partners')->assertOk()->json('items'), 'code'));

        // Quem chegou pelo convênio recebe o cupom dele no checkout; quem trouxe um cupom no link, o do link.
        $viaPartner = $this->createTenantWithOwner();
        TenantAttribution::admin()->create(['id' => Cuid::generate(), 'tenantId' => $viaPartner['tenant']->id, 'partnerCode' => $code, 'signupAt' => Carbon::now()]);
        $this->assertSame($coupon, $viaPartner['client']->get('/subscription/suggested-coupon')->assertOk()->json('couponCode'));
        $viaLink = $this->createTenantWithOwner();
        TenantAttribution::admin()->create(['id' => Cuid::generate(), 'tenantId' => $viaLink['tenant']->id, 'partnerCode' => $code, 'couponCode' => 'LINK10', 'signupAt' => Carbon::now()]);
        $this->assertSame('LINK10', $viaLink['client']->get('/subscription/suggested-coupon')->json('couponCode'));
        $this->assertNull($this->createTenantWithOwner()['client']->get('/subscription/suggested-coupon')->json('couponCode'));
        // Convênio desligado: o cupom dele deixa de ser sugerido.
        $sa['client']->put('/superadmin/partners/'.$created->json('id'), ['code' => $code, 'name' => 'CAA de teste', 'kind' => 'CAA', 'couponCode' => $coupon, 'isActive' => false])->assertOk();
        $this->assertNull($viaPartner['client']->get('/subscription/suggested-coupon')->json('couponCode'));
    }
}
