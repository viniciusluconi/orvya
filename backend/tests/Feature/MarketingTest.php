<?php

namespace Tests\Feature;

use App\Core\Database\Cuid;
use App\Models\MarketingSpend;
use App\Models\SiteHitDaily;
use App\Models\TenantAttribution;
use App\Models\User;
use App\Modules\Marketing\AcquisitionReportService;
use App\Modules\Marketing\MarketingEvents;
use Illuminate\Support\Carbon;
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

    private function hit(array $body, string $userAgent = self::BROWSER)
    {
        return AcessoAgent::guest($this)->post('/public/hits', $body, ['User-Agent' => $userAgent], false);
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
        SiteHitDaily::admin()->insert(['day' => $iso, 'kind' => 'cta', 'path' => '/recursos/publicacoes', 'button' => 'hero-comece', 'utmSource' => $source, 'utmMedium' => 'cpc', 'clickType' => 'gclid', 'count' => 25]);

        $put = $sa['client']->put('/superadmin/acquisition/spend', ['month' => $day->format('Y-m'), 'channel' => 'GOOGLE_ADS', 'amount' => 500.5, 'notes' => 'Campanha de teste']);
        $put->assertOk();
        $this->assertSame(50050, $put->json('amountCents'));
        $sa['client']->put('/superadmin/acquisition/spend', ['month' => '2026-13', 'channel' => 'GOOGLE_ADS', 'amount' => 1])->assertStatus(422);

        $bySource = $sa['client']->get("/superadmin/acquisition?from=$iso&to=$iso&dimension=source")->assertOk();
        $row = collect($bySource->json('rows'))->firstWhere('key', $source);
        $this->assertSame([340, 25, 2, 2, 1, 1, 1, 21900], [$row['visits'], $row['clicks'], $row['signups'], $row['trials'], $row['imported'], $row['treated'], $row['paid'], $row['firstPaidCents']]);

        $byChannel = $sa['client']->get("/superadmin/acquisition?from=$iso&to=$iso&dimension=channel")->assertOk();
        $google = collect($byChannel->json('rows'))->firstWhere('key', 'GOOGLE_ADS');
        $this->assertSame([2, 1, 50050, 50050], [$google['signups'], $google['paid'], $google['spendCents'], $google['costPerCustomerCents']]);
        $this->assertSame('Google Ads', $google['label']);

        $csv = $sa['client']->get("/superadmin/acquisition/export?from=$iso&to=$iso&dimension=source")->assertOk();
        $this->assertStringContainsString('Valor;Visitas;Cliques nos botões;Cadastros', (string) $csv->getContent());
        $this->assertStringContainsString("$source;340;25;2;2;1;1;1;219,00", (string) $csv->getContent());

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
}
