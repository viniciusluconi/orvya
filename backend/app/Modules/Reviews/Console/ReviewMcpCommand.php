<?php

namespace App\Modules\Reviews\Console;

use App\Models\ModuleReview;
use App\Modules\Reviews\Review\CheckRunner;
use App\Modules\Reviews\Review\ReviewAgent;
use App\Modules\Reviews\Review\ReviewCatalog;
use App\Modules\Reviews\Review\ReviewMcpServer;
use App\Modules\Reviews\Review\ReviewTools;
use App\Modules\Reviews\Review\ReviewWorkspace;
use Illuminate\Console\Command;

/**
 * Servidor MCP de uma revisão em andamento, iniciado pelo Claude Code (--mcp-config) no modo Claude Code. Não é um
 * terminal: atende só as ferramentas da revisão, e só enquanto a revisão está em andamento.
 */
class ReviewMcpCommand extends Command
{
    protected $signature = 'orvya:review-mcp {review : ID da revisão}';

    protected $description = 'Servidor MCP das ferramentas de uma revisão por IA (uso interno do Claude Code)';

    protected $hidden = true;

    public function handle(): int
    {
        set_time_limit(0);
        // Avisos do PHP na saída padrão corromperiam o protocolo.
        ini_set('display_errors', 'stderr');
        $review = ModuleReview::admin()->find((string) $this->argument('review'));
        $target = $review ? ReviewCatalog::find($review->targetKey) : null;
        if (! $review || $review->status !== 'RUNNING' || $review->finishedAt || ! $target) {
            fwrite(STDERR, "Revisão inexistente ou encerrada.\n");

            return self::FAILURE;
        }
        $tools = new ReviewTools($review, $target, new ReviewWorkspace((string) config('reviews.workspace'), ReviewAgent::stateDir($review)), new CheckRunner);
        (new ReviewMcpServer($review, $tools))->serve(STDIN, STDOUT);

        return self::SUCCESS;
    }
}
