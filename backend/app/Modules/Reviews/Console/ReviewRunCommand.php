<?php

namespace App\Modules\Reviews\Console;

use App\Models\ModuleReview;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Review\CheckRunner;
use App\Modules\Reviews\Review\ReviewAgent;
use App\Modules\Reviews\Review\ReviewWorkspace;
use Illuminate\Console\Command;

/** Roda uma revisão já reservada pelo executor (processo próprio, iniciado por orvya:reviews-worker). */
class ReviewRunCommand extends Command
{
    protected $signature = 'orvya:review-run {review : ID da revisão}';

    protected $description = 'Roda uma revisão por IA reservada pelo executor';

    protected $hidden = true;

    public function handle(AnthropicService $ai): int
    {
        set_time_limit(0);
        $review = ModuleReview::admin()->find((string) $this->argument('review'));
        if (! $review || $review->status !== 'RUNNING' || $review->finishedAt) {
            $this->error('Revisão inexistente, ainda na fila ou já encerrada.');

            return self::FAILURE;
        }
        $workspace = new ReviewWorkspace((string) config('reviews.workspace'), ReviewAgent::stateDir($review));
        $done = (new ReviewAgent($ai, $workspace, new CheckRunner))->run($review);
        $this->info("Revisão {$done->id}: {$done->status}.");

        return self::SUCCESS;
    }
}
