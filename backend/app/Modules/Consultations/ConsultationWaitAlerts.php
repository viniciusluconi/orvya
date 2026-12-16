<?php

namespace App\Modules\Consultations;

use App\Core\Context\Ctx;
use App\Models\Consultation;
use App\Models\Tenant;
use App\Modules\Alerts\AlertsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Atendimento "Aguardando o cliente" há mais de N dias (padrão 3, em Configurações › Escritório): avisa o responsável
 * uma vez por período de espera. Nada vai ao cliente: o aviso é interno, para o escritório decidir o próximo passo.
 */
class ConsultationWaitAlerts
{
    public const CRON = 'consultations.waiting';

    /** Uma rodada por dia, no início do expediente. */
    public const CRON_PATTERN = '40 7 * * *';

    public function __construct(private AlertsService $alerts) {}

    /** @return array{alerted: int, failed: int} */
    public function run(?Carbon $now = null, ?string $onlyTenant = null): array
    {
        $now = ($now ?? Carbon::now())->copy()->utc();
        $result = ['alerted' => 0, 'failed' => 0];
        $tenants = Tenant::admin()->whereNull('deletedAt')->whereIn('status', ['ACTIVE', 'TRIAL'])
            ->when($onlyTenant, static fn ($q) => $q->where('id', $onlyTenant))
            ->get(['id', 'status', 'trialEndsAt', 'consultationWaitDays']);
        foreach ($tenants as $tenant) {
            if ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && $tenant->trialEndsAt->lt($now)) {
                continue;
            }
            $limit = $now->copy()->subDays(max(1, (int) $tenant->consultationWaitDays));
            $rows = Consultation::admin()->where('tenantId', $tenant->id)->whereNull('deletedAt')->where('status', 'ACTIVE')
                ->where('waitingOn', 'CLIENT')->whereNull('waitingAlertedAt')->where('waitingSince', '<=', $limit)
                ->orderBy('waitingSince')->limit(500)->get(['id', 'tenantId', 'subject', 'responsibleId', 'waitingSince']);
            foreach ($rows as $c) {
                try {
                    Ctx::runAsTenant($tenant->id, function () use ($c, $now) {
                        $days = (int) $c->waitingSince->diffInDays($now);
                        $this->alerts->notify($c->responsibleId, [
                            'tenantId' => $c->tenantId,
                            'category' => 'OTHER',
                            'title' => mb_substr("Atendimento aguardando o cliente há $days dias: {$c->subject}", 0, 200),
                            'body' => 'Sem retorno do cliente desde '.$c->waitingSince->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y').'.',
                            'link' => "/app/consultations/{$c->id}",
                            'prefKey' => 'consultationWaiting',
                            'dedupeKey' => "consultation-waiting:{$c->id}:".$c->waitingSince->getTimestampMs(),
                            // Ser responsável não dá acesso ao atendimento de processo que a pessoa não vê.
                            'consultationId' => $c->id,
                        ]);
                    });
                    // Marca mesmo sem destinatário ativo: o aviso é um por período de espera, e não uma fila. Só marca o
                    // período lido: se a vez mudou durante a rodada, o período novo fica livre para o seu próprio aviso.
                    Consultation::admin()->where('id', $c->id)->where('tenantId', $c->tenantId)->where('waitingOn', 'CLIENT')
                        ->where('waitingSince', $c->waitingSince)->whereNull('waitingAlertedAt')->toBase()->update(['waitingAlertedAt' => $now]);
                    $result['alerted']++;
                } catch (Throwable $e) {
                    $result['failed']++;
                    Log::error(self::CRON.": falha no atendimento {$c->id}: ".$e->getMessage());
                }
            }
        }

        return $result;
    }
}
