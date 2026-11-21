<?php

namespace App\Modules\Support\Console;

use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Support\Assistant\AssistantEval;
use App\Modules\Support\Assistant\AssistantSettings;
use App\Modules\Support\Assistant\AssistantUsage;
use App\Modules\Support\SupportChannels;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\File;
use Throwable;

/**
 * Avaliação do assistente do Atendimento antes de trocar prompt, modelo ou esforço: roda os casos de
 * `tests/Fixtures/support-eval/` com as ferramentas simuladas, confere os critérios objetivos, pede a nota de um modelo
 * juiz e mostra o custo da rodada. Usa a chave de API da integração do modelo (Anthropic ou OpenAI) e custa API: fica
 * fora do CI.
 */
class AssistantEvalCommand extends Command
{
    protected $signature = 'orvya:assistant-eval
        {casos?* : Ids ou categorias dos casos (sem nada, todos)}
        {--model= : Modelo a avaliar (padrão: o do assistente)}
        {--effort= : Esforço a avaliar: low, medium ou high (padrão: o do assistente)}
        {--judge-model= : Modelo do juiz (padrão: o mesmo avaliado)}
        {--no-judge : Só os critérios objetivos, sem o modelo juiz}
        {--file= : Arquivo de casos (padrão: tests/Fixtures/support-eval/cases.json)}
        {--json= : Grava o relatório completo neste arquivo}
        {--check : Só confere o formato dos casos, sem chamar a API}
        {--yes : Roda sem pedir confirmação}';

    protected $description = 'Avalia o assistente do Atendimento com os casos de teste (custa API)';

    public function handle(AssistantEval $eval, AssistantSettings $settings, AnthropicService $ai, OpenAiService $openai, SupportChannels $channels): int
    {
        set_time_limit(0);
        try {
            $cases = AssistantEval::load($this->option('file') ?: null);
        } catch (Throwable $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }
        if ($errors = AssistantEval::validate($cases)) {
            foreach ($errors as $error) {
                $this->error($error);
            }

            return self::FAILURE;
        }
        if ($this->option('check')) {
            $this->info(count($cases).' casos no formato certo.');

            return self::SUCCESS;
        }
        $only = array_values(array_filter(array_map('strval', (array) $this->argument('casos'))));
        if ($only) {
            $cases = array_values(array_filter($cases, static fn ($c) => in_array($c['id'], $only, true) || in_array($c['categoria'], $only, true)));
            if (! $cases) {
                $this->error('Nenhum caso com esses ids ou categorias.');

                return self::FAILURE;
            }
        }
        $model = (string) ($this->option('model') ?: $settings->model());
        $effort = (string) ($this->option('effort') ?: $settings->effort());
        $judgeModel = (string) ($this->option('judge-model') ?: $model);
        $provider = AssistantSettings::providerOf($model);
        if (! $provider || ! AssistantSettings::providerOf($judgeModel)) {
            $this->error('Modelo desconhecido. Modelos: '.implode(', ', [...array_keys(AnthropicService::MODELS), ...array_keys(OpenAiService::models('api'))]).'.');

            return self::FAILURE;
        }
        foreach (array_unique([$provider, (string) AssistantSettings::providerOf($judgeModel)]) as $p) {
            if ($p === 'openai' ? ! $openai->apiUsable() : ! $ai->apiKey()) {
                $this->error($p === 'openai'
                    ? 'Cadastre a chave de API e ligue a integração em Integrações › OpenAI: a avaliação usa a mesma chave do assistente (nunca o Codex CLI).'
                    : 'Cadastre a chave de API em Integrações › Anthropic: a avaliação usa a mesma chave do assistente (nunca o Claude Code).');

                return self::FAILURE;
            }
        }
        if (! isset(AssistantSettings::EFFORTS[$effort]) || ! in_array($effort, AssistantSettings::models($provider)[$model]['efforts'] ?? [], true)) {
            $this->error('Esforço inválido para este modelo. Use low, medium ou high.');

            return self::FAILURE;
        }
        $judge = ! $this->option('no-judge');
        $this->line(count($cases)." casos com {$model} (esforço {$effort})".($judge ? ", juiz {$judgeModel}" : ', sem juiz').'. Custa API; o gasto não entra no teto do assistente.');
        if (! $this->option('yes') && ! $this->confirm('Rodar a avaliação?', true)) {
            return self::FAILURE;
        }
        $channel = $channels->get('WHATSAPP');
        $rows = [];
        $report = [];
        $totals = ['cost' => 0.0, 'judgeCost' => 0.0, 'usage' => ['input' => 0, 'output' => 0, 'cacheRead' => 0, 'cacheWrite' => 0], 'passed' => 0, 'approved' => 0, 'notes' => []];
        foreach ($cases as $case) {
            $run = $eval->runCase($case, $channel, $model, $effort);
            $fails = AssistantEval::check($case, $run);
            $verdict = null;
            if ($judge && $run['text'] !== '') {
                try {
                    $verdict = $eval->judge($case, $run, $judgeModel);
                } catch (Throwable $e) {
                    $verdict = ['nota' => 0, 'aprovado' => false, 'motivo' => 'Juiz indisponível: '.(OpenAiService::isModel($judgeModel) ? $openai->explainApiError($e) : AnthropicService::explainApiError($e)), 'cost' => 0.0];
                }
            }
            $totals['cost'] += $run['cost'];
            $totals['judgeCost'] += $verdict['cost'] ?? 0.0;
            foreach ($totals['usage'] as $key => $value) {
                $totals['usage'][$key] = $value + $run['usage'][$key];
            }
            $totals['passed'] += $fails ? 0 : 1;
            if ($verdict && $verdict['nota'] > 0) {
                $totals['notes'][] = $verdict['nota'];
                $totals['approved'] += $verdict['aprovado'] ? 1 : 0;
            }
            $rows[] = [
                $case['id'],
                $run['tools'] ? implode(', ', array_unique(array_column($run['tools'], 'name'))) : '—',
                $fails ? 'falhou: '.implode('; ', $fails) : 'ok',
                $verdict ? ($verdict['nota'] ?: '—').($verdict['aprovado'] ? ' ✓' : '') : '—',
                'US$ '.number_format($run['cost'] + ($verdict['cost'] ?? 0.0), 4),
            ];
            $report[] = ['caso' => $case['id'], 'categoria' => $case['categoria'], 'ferramentas' => $run['tools'], 'resposta' => $run['text'], 'falhas' => $fails, 'juiz' => $verdict, 'chamadas' => $run['calls'], 'uso' => $run['usage'], 'custo' => $run['cost']];
            $this->output->write('.');
        }
        $this->newLine();
        $this->table(['Caso', 'Ferramentas', 'Critérios', 'Juiz', 'Custo'], $rows);
        $n = count($cases);
        $input = $totals['usage']['input'] + $totals['usage']['cacheRead'] + $totals['usage']['cacheWrite'];
        $summary = [
            'modelo' => $model, 'esforco' => $effort, 'juiz' => $judge ? $judgeModel : null, 'casos' => $n,
            'criterios_ok' => $totals['passed'],
            'aprovados_pelo_juiz' => $judge ? $totals['approved'] : null,
            'nota_media' => $totals['notes'] ? round(array_sum($totals['notes']) / count($totals['notes']), 2) : null,
            'custo_assistente_usd' => round($totals['cost'], 4),
            'custo_juiz_usd' => round($totals['judgeCost'], 4),
            'custo_total_usd' => round($totals['cost'] + $totals['judgeCost'], 4),
            'custo_medio_por_caso_usd' => $n ? round($totals['cost'] / $n, 4) : 0,
            'tokens' => $totals['usage'],
            'cache_lido' => $input ? round($totals['usage']['cacheRead'] / $input, 3) : 0,
            'precos_conferidos_em' => AssistantUsage::PRICES_CHECKED_AT,
        ];
        $this->line("Critérios objetivos: {$summary['criterios_ok']} de {$n}.".($judge ? " Juiz: {$summary['aprovados_pelo_juiz']} aprovados, nota média ".($summary['nota_media'] ?? '—').'.' : ''));
        $this->line('Custo da rodada: US$ '.number_format($summary['custo_total_usd'], 4).' (assistente US$ '.number_format($summary['custo_assistente_usd'], 4).', juiz US$ '.number_format($summary['custo_juiz_usd'], 4).'; média de US$ '.number_format($summary['custo_medio_por_caso_usd'], 4).' por caso). Cache lido: '.round($summary['cache_lido'] * 100).'% da entrada. Preços conferidos em '.AssistantUsage::PRICES_CHECKED_AT.'.');
        if ($path = $this->option('json')) {
            File::put((string) $path, json_encode(['resumo' => $summary, 'casos' => $report], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)."\n");
            $this->line("Relatório completo em {$path}.");
        }

        return $totals['passed'] === $n ? self::SUCCESS : self::FAILURE;
    }
}
