<?php

namespace App\Modules\Support\Console;

use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Tasks\AdminTaskService;
use App\Modules\Support\Reference\ProductReference;
use Illuminate\Console\Command;
use Throwable;

/**
 * Gera a referência do produto do assistente do Atendimento a partir do código (uma página por área, em
 * `backend/resources/assistant/referencia/`). Só refaz o que mudou, a menos que `--force` ou as áreas sejam pedidas.
 *
 * Precisa do repositório inteiro (backend e frontend): rode num checkout ou peça ao executor de revisões com
 * `--executor`. As páginas ficam no repositório para uma pessoa revisar antes do commit e de ligar o assistente.
 */
class AssistantReferenceCommand extends Command
{
    protected $signature = 'orvya:assistant-reference
        {areas?* : Áreas a gerar (sem áreas, as que mudaram desde a última geração)}
        {--force : Refaz todas as áreas, mesmo sem mudança no código}
        {--list : Só mostra as áreas, quantos arquivos cada uma lê e o que está desatualizado}
        {--executor : Pede a geração ao executor de revisões (que tem o repositório) em vez de gerar aqui}';

    protected $description = 'Gera a referência do produto do assistente do Atendimento a partir do código';

    public function handle(AnthropicService $ai, AdminTaskService $tasks, ProductReference $reference): int
    {
        set_time_limit(0);
        $areas = array_values(array_filter(array_map('strval', (array) $this->argument('areas'))));
        if ($this->option('list')) {
            $stale = $reference->stale();
            $rows = [];
            foreach (ProductReference::AREAS as $slug => $area) {
                $rows[] = [$slug, $area['title'], count($reference->sources($slug)), in_array($slug, $stale, true) ? 'sim' : 'não'];
            }
            $this->table(['Área', 'Título', 'Arquivos', 'Desatualizada'], $rows);
            $s = $reference->status();
            $this->line("Páginas: {$s['pages']} de {$s['areas']}; ".($s['tokens'] ? number_format($s['tokens'], 0, ',', '.').' tokens.' : 'tamanho em tokens não medido.'));

            return self::SUCCESS;
        }
        try {
            if ($this->option('executor')) {
                $task = $tasks->enqueue('assistant.reference', array_filter(['areas' => $areas ?: null, 'force' => $this->option('force') ?: null]));
                $this->info("Pedido enviado ao executor de revisões (tarefa {$task['id']}). As páginas ficam no repositório para revisão antes do commit.");

                return self::SUCCESS;
            }
            $done = $reference->build($ai, $areas ?: null, (bool) $this->option('force'), fn (string $line) => $this->line($line));
        } catch (Throwable $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }
        $this->info($done
            ? 'Referência atualizada: '.implode(', ', $done).'. Revise as páginas em '.$reference->dir().' antes de ligar o assistente.'
            : 'Referência em dia: nada mudou no código desde a última geração.');

        return self::SUCCESS;
    }
}
