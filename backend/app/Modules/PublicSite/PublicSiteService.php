<?php

namespace App\Modules\PublicSite;

use App\Modules\Plans\PlansService;
use App\Modules\PublicTools\OabPreviewService;
use App\Modules\Support\Site\SiteChatSettings;
use App\Modules\Support\SupportSettings;
use Illuminate\Support\Carbon;

/**
 * O que o site externo precisa do Orvya numa chamada só: marca, endereços, catálogo de planos, ferramentas ligadas e o
 * chat do site (ligado, o horário da equipe em texto e se a IA responde; se a equipe está no horário agora vem de
 * `/public/site/chat/status`, fora do cache).
 */
class PublicSiteService
{
    public const VERSION = 1;

    public function __construct(private PlansService $plans, private OabPreviewService $oabPreview, private SiteChatSettings $siteChat, private SupportSettings $support) {}

    /** @return array<string, mixed> */
    public function snapshot(): array
    {
        $b = (array) config('brand');
        $links = (array) ($b['links'] ?? []);
        $address = (array) ($b['address'] ?? []);

        return [
            'version' => self::VERSION,
            'generatedAt' => Carbon::now()->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'brand' => [
                'name' => $b['name'] ?? '',
                'company' => $b['company'] ?? '',
                'companyId' => $b['company_id'] ?? '',
                'address' => [
                    'street' => $address['street'] ?? '',
                    'city' => $address['city'] ?? '',
                    'region' => $address['region'] ?? '',
                    'postalCode' => $address['postal_code'] ?? '',
                ],
                'supportEmail' => $b['support_email'] ?? '',
                'contactEmail' => $b['contact_email'] ?? '',
                'instagram' => $b['instagram'] ?? '',
                'instagramHandle' => $b['instagram_handle'] ?? '',
                'youtube' => $b['youtube'] ?? '',
            ],
            'links' => [
                'site' => $links['site'] ?? '',
                'app' => $links['app'] ?? '',
                'helpCenter' => $links['help_center'] ?? '',
                'terms' => $links['terms'] ?? '',
                'privacy' => $links['privacy'] ?? '',
            ],
            // O mesmo catálogo de GET /plans.
            'plans' => $this->plans->publicList(),
            'tools' => ['oabPreview' => $this->oabPreview->config()['oabPreviewEnabled']],
            // `assistant`: a IA responde o chat agora (a chave do site e o assistente ligado, pronto e dentro do teto).
            'chat' => ['enabled' => $this->siteChat->enabled(), 'hours' => $this->support->hours(), 'assistant' => $this->siteChat->assistantActive()],
        ];
    }
}
