<?php

namespace App\Modules\Marketing;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Services\AuditService;
use App\Core\Shared\Schemas\Auth as AuthSchemas;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;

/** Super Admin › Aquisição: funil por origem, exportação, gasto mensal por canal e a origem na ficha do escritório. */
#[RequirePlatformAreas('CLIENTS')]
class AcquisitionAdminController extends Controller
{
    public function __construct(private AcquisitionReportService $report, private AttributionService $attribution, private AuditService $audit, private ConversionsService $conversions, private ConversionSettings $conversionSettings, private PartnersService $partnersService) {}

    /** Convênios (CAA, subseção ou outra entidade), com o cupom e as condições. */
    #[RequirePlatform('platform.read')]
    public function partners()
    {
        return ['items' => $this->partnersService->list()];
    }

    #[RequirePlatform('platform.write')]
    public function createPartner()
    {
        return $this->partnersService->save(null, $this->body(Schemas::partner()));
    }

    #[RequirePlatform('platform.write')]
    public function updatePartner(string $id)
    {
        return $this->partnersService->save($id, $this->body(Schemas::partner()));
    }

    /** A saída de conversões mais recente (Google Ads, Meta e Microsoft Ads), com a situação de cada envio. */
    #[RequirePlatform('platform.read')]
    public function conversions()
    {
        return ['items' => $this->conversions->recent()];
    }

    /** Integrações › Conversões de anúncios (área Plataforma): desligadas por padrão, segredos nunca saem. */
    #[RequirePlatformAreas('PLATFORM')]
    #[RequirePlatform('platform.read')]
    public function conversionSettings()
    {
        return $this->conversionSettings->view();
    }

    #[RequirePlatformAreas('PLATFORM')]
    #[RequirePlatform('platform.write')]
    public function saveConversionSettings()
    {
        $before = $this->conversionSettings->view();
        $after = $this->conversionSettings->save($this->body(Schemas::conversionSettings()), Ctx::userId());
        $strip = static fn (array $v) => ['policyPublishedAt' => $v['policyPublishedAt'], 'google' => $v['google']['enabled'], 'microsoft' => $v['microsoft']['enabled'], 'meta' => $v['meta']['enabled']];
        $this->audit->log(['action' => 'integration.ads-conversions.save', 'entity' => 'GlobalSetting', 'entityId' => ConversionSettings::KEY, 'before' => $strip($before), 'after' => $strip($after)]);

        return $after;
    }

    #[RequirePlatform('platform.read')]
    public function report()
    {
        $q = $this->query(Schemas::reportQuery());

        return $this->report->report($q['from'] ?? null, $q['to'] ?? null, $q['dimension']);
    }

    #[RequirePlatform('platform.read')]
    public function export()
    {
        $q = $this->query(Schemas::reportQuery());

        return Http::sendFile($this->report->csv($q['from'] ?? null, $q['to'] ?? null, $q['dimension']), 'orvya-aquisicao-'.Http::stamp().'.csv', Http::CSV);
    }

    #[RequirePlatform('platform.read')]
    public function spend()
    {
        $q = $this->query(Schemas::spendQuery());

        return ['items' => $this->report->spend($q['from'] ?? null, $q['to'] ?? null), 'channels' => array_map(static fn ($c) => ['value' => $c, 'label' => AcquisitionReportService::CHANNEL_LABELS[$c]], Schemas::CHANNELS)];
    }

    #[RequirePlatform('platform.write')]
    public function saveSpend()
    {
        $saved = $this->report->saveSpend($this->body(Schemas::spend()));
        $this->audit->log(['action' => 'marketing.spend.save', 'entity' => 'MarketingSpend', 'entityId' => $saved['month'].':'.$saved['channel'], 'after' => $saved]);

        return $saved;
    }

    /** Origem e marcos do funil do escritório, com o "Como conheceu" de quem fez o cadastro. */
    #[RequirePlatform('platform.read')]
    public function tenant(string $id)
    {
        if (! Tenant::admin()->where('id', $id)->exists()) {
            throw Errors::notFound('Escritório não encontrado.');
        }
        $userId = TenantAttribution::admin()->where('tenantId', $id)->value('userId');
        $user = $userId ? User::admin()->find($userId, ['id', 'name', 'signupSources', 'signupSourceOther']) : null;
        $sources = $user ? (array) ($user->signupSources ?? []) : [];

        return [
            'attribution' => $this->attribution->forTenant($id),
            'howHeard' => $user ? ['sources' => $sources, 'labels' => array_map(static fn ($s) => AuthSchemas::SIGNUP_SOURCE_LABELS[$s] ?? $s, $sources), 'other' => $user->signupSourceOther] : null,
        ];
    }
}
