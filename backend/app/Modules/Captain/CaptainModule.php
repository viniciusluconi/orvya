<?php

namespace App\Modules\Captain;

use App\Core\Jobs\JobsService;
use App\Modules\Captain\Engine\CaptainEngine;
use App\Modules\Captain\Engine\ManagedAgentsEngine;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficeLlmClient;
use Illuminate\Support\ServiceProvider;

/**
 * Captain, a IA do Orvya (marca e código do Captain do Chatwoot), com os Managed Agents da Anthropic como motor:
 * a resposta nas conversas (`captain.reply`, na fila longa: a sessão pode levar minutos), a sincronização dos
 * agentes (`captain.sync`), os documentos por URL (`captain.document`) e os FAQs das conversas encerradas
 * (`captain.faqs`). No app dos escritórios (`Office/`), o motor é `OfficeLlm`: Messages API da Anthropic (Captain e
 * Claude) e API Responses do ChatGPT. Os testes trocam os motores por `FakeEngine` e `FakeOfficeLlm`.
 */
class CaptainModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(CaptainEngine::class, ManagedAgentsEngine::class);
        $this->app->singleton(OfficeLlm::class, OfficeLlmClient::class);
    }

    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->register(CaptainReplyService::JOB, fn (array $d) => $this->app->make(CaptainReplyService::class)->replyJob($d), ['queue' => JobsService::LONG_QUEUE, 'timeout' => 600]);
        $jobs->register(CaptainReplyService::JOB_FAQS, fn (array $d) => $this->app->make(CaptainCopilot::class)->faqsJob((string) $d['conversationId']), ['queue' => JobsService::LONG_QUEUE, 'timeout' => 300]);
        $jobs->register(CaptainAssistantsService::JOB_SYNC, fn (array $d) => $this->app->make(CaptainAssistantsService::class)->syncJob((string) $d['assistantId']));
        $jobs->register(CaptainAssistantsService::JOB_DOCUMENT, fn (array $d) => $this->app->make(CaptainKnowledge::class)->fetchJob((string) $d['documentId']));
    }
}
