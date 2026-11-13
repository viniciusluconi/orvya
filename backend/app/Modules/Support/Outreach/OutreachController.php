<?php

namespace App\Modules\Support\Outreach;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Modules\Subscription\DunningService;
use App\Modules\Support\Schemas;
use App\Modules\Support\SupportChannels;
use App\Modules\Support\SupportTemplateChannel;
use Throwable;

/**
 * Super Admin › Atendimento › Mensagens automáticas: a chave geral, o horário de envio, os limites, as jornadas (ligar,
 * dias, o modelo e a situação dele na Meta, os números de 30 dias) e os últimos envios. Área Clientes; ler pede
 * `platform.read`, salvar e rodar agora pedem `platform.write` (com auditoria).
 */
#[RequirePlatformAreas('CLIENTS')]
class OutreachController extends Controller
{
    public function __construct(
        private OutreachSettings $settings,
        private OutreachService $outreach,
        private OutreachConsent $consent,
        private SupportChannels $channels,
        private DunningService $dunning,
        private AuditService $audit,
    ) {}

    #[RequirePlatform('platform.read')]
    public function view()
    {
        return $this->payload();
    }

    #[RequirePlatform('platform.write')]
    public function save()
    {
        $saved = $this->settings->save($this->body(Schemas::outreach()), Ctx::userId());
        $this->audit->log(['action' => 'support.outreach.update', 'entity' => 'GlobalSetting', 'entityId' => OutreachSettings::SETTING, 'tenantId' => null, 'before' => $saved['before'], 'after' => $saved['after']]);

        return $this->payload();
    }

    #[RequirePlatform('platform.read')]
    public function sends()
    {
        $q = $this->query(Schemas::outreachSends());

        return ['sends' => $this->outreach->recentSends($q['journey'] ?? null, (int) $q['limit'])];
    }

    /** Roda uma rodada agora (as mesmas regras do agendador: horário, consentimento, limites e idempotência). */
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function run()
    {
        $result = $this->outreach->run();
        $this->audit->log(['action' => 'support.outreach.run', 'entity' => 'GlobalSetting', 'entityId' => OutreachSettings::SETTING, 'tenantId' => null, 'after' => array_diff_key($result, ['journeys' => true])]);

        return ['result' => $result] + $this->payload();
    }

    /** @return array<string, mixed> */
    private function payload(): array
    {
        $s = $this->settings->get();
        $issues = $this->settings->issues();
        $stats = $this->outreach->stats();
        try {
            $channel = $this->channels->get('WHATSAPP');
        } catch (Throwable) {
            $channel = null;
        }
        $journeys = [];
        foreach (OutreachJourneys::JOURNEYS as $key => $j) {
            $template = $channel instanceof SupportTemplateChannel ? $channel->namedTemplate($j['template']) : null;
            $journeys[] = [
                'key' => $key,
                'label' => $j['label'],
                'group' => $j['group'],
                'purpose' => $j['purpose'],
                'category' => OutreachJourneys::category($key),
                'description' => $j['description'],
                'audience' => $j['audience'],
                'enabled' => $s['journeys'][$key]['enabled'],
                'days' => $s['journeys'][$key]['days'],
                'defaultDays' => $j['days'],
                'daysLabel' => $j['daysLabel'] ?? null,
                'daysMax' => $j['daysMax'] ?? null,
                'templateName' => $j['template'],
                'template' => $template ? array_intersect_key($template, ['status' => true, 'statusLabel' => true, 'category' => true, 'categoryLabel' => true, 'preview' => true]) : null,
                'stats' => $stats[$key],
            ];
        }
        $policy = $this->dunning->policy();

        return [
            'settings' => array_diff_key($s, ['journeys' => true]),
            'status' => ['enabled' => $s['enabled'], 'ready' => ! $issues, 'issues' => $issues, 'active' => $s['enabled'] && ! $issues, 'inWindow' => $this->settings->inWindow(), 'window' => $this->settings->windowText()],
            'groups' => array_map(static fn ($k, $v) => ['key' => $k, 'label' => $v], array_keys(OutreachJourneys::GROUPS), OutreachJourneys::GROUPS),
            'journeys' => $journeys,
            'consents' => ['account' => $this->consent->count('ACCOUNT'), 'marketing' => $this->consent->count('MARKETING')],
            'dunning' => ['enabled' => (bool) $policy['enabled'], 'overdueNoticeDays' => array_values(array_slice((array) $policy['overdueNoticeDays'], 0, 3)), 'suspendAfterDays' => (int) $policy['suspendAfterDays']],
            'defaults' => array_diff_key(OutreachSettings::DEFAULTS, ['enabled' => true]),
            'texts' => array_map(static fn ($t) => ['label' => $t['label'], 'text' => $t['text']], OutreachConsent::TEXTS),
        ];
    }
}
