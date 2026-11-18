<?php

namespace App\Modules\Subscription;

use App\Core\Services\AuditService;
use App\Models\AuditLog;
use App\Models\Tenant;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Mensagens do teste grátis que levam ao momento de valor (importar os processos e tratar a primeira publicação): o
 * e-mail de boas-vindas logo depois do cadastro e o aviso 2 dias antes do fim do teste. O de teste encerrado continua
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
