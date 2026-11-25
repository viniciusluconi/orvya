<?php

namespace App\Modules\Support;

use App\Core\Jobs\JobsService;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Tasks\AdminTaskService;
use App\Modules\Support\Assistant\AssistantSettings;
use App\Modules\Support\Assistant\SupportAssistant;
use App\Modules\Support\Console\AssistantEvalCommand;
use App\Modules\Support\Console\AssistantReferenceCommand;
use App\Modules\Support\Outreach\OutreachService;
use App\Modules\Support\Site\SiteChatChannel;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\ServiceProvider;
use Throwable;

/**
 * Núcleo do atendimento: o registro dos canais (os módulos de canal registram os seus no boot; o chat do site, que não
 * tem provedor, é registrado aqui, em `Site/`), a resposta às mensagens recebidas (`support.answer`, pela fila), o
 * assistente de IA (`support.assistant.reply`, na fila própria `orvya-support`; lembretes e encerramentos em
 * `support.followups`, a cada 5 min; a referência do produto em `support.reference`, diária, pelo executor de
 * revisões), as mensagens automáticas (`support.outreach`, a cada 10 min, e as boas-vindas em
 * `support.outreach.welcome`) e a retenção diária (`support.prune`).
 */
class SupportModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(SupportChannels::class);
    }

    public function boot(): void
    {
        $this->app->make(SupportChannels::class)->register(SiteChatChannel::KEY, SiteChatChannel::class);
        $jobs = $this->app->make(JobsService::class);
        $answering = fn (): SupportAnsweringService => $this->app->make(SupportAnsweringService::class);
        $retention = fn (): SupportRetentionService => $this->app->make(SupportRetentionService::class);
        $assistant = fn (): SupportAssistant => $this->app->make(SupportAssistant::class);
        $jobs->register('support.answer', static fn (array $d) => $answering()->answer((string) $d['messageId']));
        // Resposta da IA; sem ela (falha, teto do dia, desligada no meio do caminho), a mensagem fica para a equipe.
        $jobs->register(SupportAssistant::JOB, static function (array $d) use ($assistant, $answering) {
            $outcome = is_array($d['outcome'] ?? null) ? $d['outcome'] : null;
            $result = $assistant()->reply((string) $d['messageId'], $outcome, (int) ($d['attempt'] ?? 0));
            if (in_array($result, ['FAILED', 'PAUSED', 'INACTIVE'], true)) {
                $answering()->fallback((string) $d['messageId'], $result, $outcome);
            }

            return $result;
        });
        // Lembrete e encerramento dos atendimentos parados, e a rede de segurança das mensagens que ficaram sem resposta.
        $jobs->cron('support.followups', '*/5 * * * *', static fn () => $assistant()->followUps() + ['recovered' => $answering()->recoverStuck()]);
        $jobs->cron('support.reference', '20 4 * * *', fn () => $this->refreshReference());
        $jobs->cron('support.prune', '40 3 * * *', static fn () => $retention()->prune());
        // Mensagens automáticas (jornadas de conta, cobrança e marketing), só no horário de envio; e as boas-vindas logo
        // depois do aceite no app.
        $outreach = fn (): OutreachService => $this->app->make(OutreachService::class);
        $jobs->cron(OutreachService::CRON, '*/10 * * * *', static fn () => $outreach()->run());
        $jobs->register(OutreachService::JOB_WELCOME, static fn (array $d) => $outreach()->welcomeNow((string) $d['userId']));
        if ($this->app->runningInConsole()) {
            $this->commands([AssistantReferenceCommand::class, AssistantEvalCommand::class]);
        }
    }

    /**
     * Referência do produto desatualizada: com o assistente ligado, pede ao executor de revisões (que tem o
     * repositório) para refazer só as áreas cujo código mudou. Sem o executor, fica para o comando manual.
     *
     * @return array{queued: bool, reason?: string}
     */
    private function refreshReference(): array
    {
        if (! $this->app->make(AssistantSettings::class)->get()['enabled'] || ! $this->app->make(AnthropicService::class)->usable()) {
            return ['queued' => false, 'reason' => 'assistente desligado ou Anthropic indisponível'];
        }
        try {
            $this->app->make(AdminTaskService::class)->enqueue('assistant.reference');

            return ['queued' => true];
        } catch (Throwable $e) {
            Log::info('Atendimento: referência do produto não atualizada pelo agendamento', ['reason' => $e->getMessage()]);

            return ['queued' => false, 'reason' => $e->getMessage()];
        }
    }
}
