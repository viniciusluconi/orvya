<?php

namespace App\Modules\Subscription;

use App\Core\Services\AuditService;
use App\Models\AuditLog;
use App\Models\LawsuitMonitor;
use App\Models\PublicationSearch;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Mensagens do teste grátis que levam ao momento de valor (importar os processos e tratar a primeira publicação): o
 * e-mail de boas-vindas logo depois do cadastro, o lembrete da OAB no dia seguinte e o aviso 2 dias antes do fim do teste. O de teste encerrado continua
 * em SubscriptionService::expireTrials. Uma falha no envio nunca afeta o cadastro.
 */
class TrialMessagesService
{
    public function __construct(private TenantLifecycleService $lifecycle, private AuditService $audit) {}

    private function appUrl(string $path): string
    {
        return rtrim((string) config('orvya.app_url'), '/').$path;
    }

    /** Boas-vindas aos administradores do escritório recém-criado. */
    public function welcome(string $tenantId): void
    {
        try {
            $this->lifecycle->notifyTenantAdmins(
                $tenantId, 'trial-welcome', 'Boas-vindas ao Orvya: seus processos chegam sozinhos', 'Boas-vindas ao Orvya',
                '<p>Seu escritório já está no Orvya. Em três passos, os processos e as publicações passam a chegar sozinhos e você só cuida do prazo:</p>'
                .'<ol><li><strong>Importe seus processos pela OAB</strong>: na Área de trabalho, informe o número e a UF da OAB; o Orvya encontra e cadastra os processos.</li>'
                .'<li><strong>Trate a primeira publicação</strong>: em Publicações, abra uma intimação, confira a sugestão de prazo e crie a atividade.</li>'
                .'<li><strong>Convide a equipe</strong>: em Configurações › Equipe, cada pessoa com o próprio acesso.</li></ol>'
                .'<p>Dúvidas? A Central de ajuda tem o passo a passo de cada tela, e o suporte atende por suporte@orvya.net.</p>',
                ['label' => 'Abrir o Orvya', 'url' => $this->appUrl('/app/workspace')],
            );
        } catch (Throwable $e) {
            report($e);
        }
    }

    /**
     * Diário: no dia seguinte ao cadastro (entre 20 e 44 horas depois), lembra quem ainda não informou a OAB de que é ela
     * que traz os processos e liga as publicações do DJEN. Uma vez por escritório; não vai para quem disse que não tem OAB
     * (o dono já não tem a etapa pendente). Devolve quantos foram lembrados.
     */
    public function oabReminder(?Carbon $now = null): int
    {
        $now ??= Carbon::now();
        $count = 0;
        $tenants = Tenant::admin()->where('status', 'TRIAL')->whereNull('deletedAt')->whereBetween('createdAt', [$now->copy()->subHours(44), $now->copy()->subHours(20)])->get(['id', 'ownerUserId']);
        foreach ($tenants as $t) {
            if (! $t->ownerUserId || ! User::admin()->where('id', $t->ownerUserId)->where('welcomeOabPending', true)->exists()) {
                continue;
            }
            if (LawsuitMonitor::admin()->where('tenantId', $t->id)->where('mode', 'OAB_BATCH')->exists()
                || PublicationSearch::admin()->where('tenantId', $t->id)->whereNotNull('oabNumber')->exists()
                || AuditLog::admin()->where('action', 'tenant.trial.oab-reminder')->where('entityId', $t->id)->exists()) {
                continue;
            }
            try {
                $this->lifecycle->notifyTenantAdmins(
                    $t->id, 'trial-oab', 'Falta um passo para seus processos e publicações chegarem — Orvya', 'Informe a sua OAB',
                    '<p>Seu escritório já está no Orvya, mas ainda falta a OAB.</p>'
                    .'<p>Com o número e a UF da OAB, o Orvya encontra e cadastra os seus processos e passa a acompanhar as publicações do DJEN em seu nome. Leva menos de um minuto, e as publicações chegam em poucas horas, já com as dos últimos 15 dias.</p>'
                    .'<p>Prefere ajuda? Responda este e-mail ou escreva para suporte@orvya.net e fazemos a configuração com você.</p>',
                    ['label' => 'Informar a OAB', 'url' => $this->appUrl('/boas-vindas')],
                );
                $this->audit->log(['action' => 'tenant.trial.oab-reminder', 'entity' => 'Tenant', 'entityId' => $t->id, 'tenantId' => $t->id]);
                $count++;
            } catch (Throwable $e) {
                report($e);
            }
        }

        return $count;
    }

    /**
     * Diário: avisa os escritórios em teste cujo teste termina em cerca de 2 dias (entre 36 e 60 horas), uma vez por
     * teste. Devolve quantos foram avisados.
     */
    public function endingSoon(?Carbon $now = null): int
    {
        $now ??= Carbon::now();
        $count = 0;
        $tenants = Tenant::admin()->where('status', 'TRIAL')->whereNull('deletedAt')->whereBetween('trialEndsAt', [$now->copy()->addHours(36), $now->copy()->addHours(60)])->get(['id', 'name', 'trialEndsAt', 'createdAt']);
        foreach ($tenants as $t) {
            $since = $t->createdAt ?? $now->copy()->subDays(30);
            if (AuditLog::admin()->where('action', 'tenant.trial.ending-notice')->where('entityId', $t->id)->where('createdAt', '>=', $since)->exists()) {
                continue;
            }
            $end = $t->trialEndsAt->copy()->setTimezone((string) config('orvya.commercial_timezone'))->format('d/m/Y');
            try {
                $this->lifecycle->notifyTenantAdmins(
                    $t->id, 'trial-ending', 'Seu teste grátis termina em 2 dias — Orvya', 'Seu teste termina em 2 dias',
                    '<p>O teste grátis do escritório <strong>'.$this->lifecycle->esc($t->name).'</strong> termina em <strong>'.$end.'</strong>.</p>'
                    .'<p>Para seguir com os processos monitorados e as publicações chegando sozinhas, escolha um plano antes do fim do teste. Os dados do escritório continuam guardados.</p>',
                    ['label' => 'Escolher um plano', 'url' => $this->lifecycle->planUrl()],
                );
                $this->audit->log(['action' => 'tenant.trial.ending-notice', 'entity' => 'Tenant', 'entityId' => $t->id, 'tenantId' => $t->id, 'after' => ['trialEndsAt' => $t->trialEndsAt]]);
                $count++;
            } catch (Throwable $e) {
                report($e);
            }
        }

        return $count;
    }
}
