<?php

namespace App\Modules\Captain;

use App\Core\Jobs\JobsService;
use App\Modules\Captain\Knowledge\DocumentService;
use App\Modules\Captain\Knowledge\EmbeddingClient;
use App\Modules\Captain\Knowledge\Embeddings;
use App\Modules\Captain\Knowledge\ResponseService;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficeLlmClient;
use App\Modules\Captain\Office\OfficeTriage;
use Illuminate\Support\ServiceProvider;

/**
 * Assistente, a IA do Orvya no app dos escritórios (`Office/`): o motor é `OfficeLlm`, a Messages API da Anthropic com a
 * chave de API única da plataforma. A base de conhecimento (`Knowledge/`) usa `Embeddings`, o modelo que roda no
 * próprio servidor. Os testes trocam os dois por `FakeOfficeLlm` e `FakeEmbeddings`.
 *
 * Os jobs da base de conhecimento: a leitura de um documento (que gera as FAQs), a releitura diária das páginas
 * acompanhadas e a regravação dos vetores que ficaram para trás quando o serviço de embeddings estava fora do ar. E a
 * triagem automática das publicações que chegam, a cada 5 minutos ({@see OfficeTriage}).
 */
class CaptainModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(OfficeLlm::class, OfficeLlmClient::class);
        $this->app->singleton(Embeddings::class, EmbeddingClient::class);
    }

    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $documents = fn (): DocumentService => $this->app->make(DocumentService::class);
        $responses = fn (): ResponseService => $this->app->make(ResponseService::class);
        // Ler um documento é chamar o modelo várias vezes: o prazo é largo. Quem enfileira pede uma tentativa só,
        // porque repetir gastaria a franquia do escritório de novo pelo mesmo documento.
        $jobs->register(DocumentService::JOB, static fn (array $d) => $documents()->index($d), ['timeout' => 900]);
        $jobs->register(DocumentService::REEMBED_JOB, static fn () => ['gravados' => $responses()->reembedMissing()]);
        $jobs->cron(DocumentService::SYNC_JOB, '23 4 * * *', static fn () => $documents()->syncDue());
        $triage = fn (): OfficeTriage => $this->app->make(OfficeTriage::class);
        $jobs->register(OfficeTriage::JOB, static fn (array $d) => $triage()->run($d), ['timeout' => 180]);
        $jobs->cron(OfficeTriage::CRON, '*/5 * * * *', static fn () => $triage()->due());
    }
}
