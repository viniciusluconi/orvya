<?php

namespace App\Modules\Captain;

use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficeLlmClient;
use Illuminate\Support\ServiceProvider;

/**
 * Amicus, a IA do Orvya no app dos escritórios (`Office/`): o motor é `OfficeLlm`, com a Messages API da Anthropic
 * (Amicus e Claude) e a API Responses do ChatGPT. Os testes trocam o motor por `FakeOfficeLlm`.
 */
class CaptainModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(OfficeLlm::class, OfficeLlmClient::class);
    }
}
