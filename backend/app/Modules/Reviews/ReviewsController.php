<?php

namespace App\Modules\Reviews;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Modules\Reviews\Review\ModuleReviewService;

/** Revisões por IA (área própria do menu do Super Admin): catálogo, fila, histórico, detalhe, diff e cancelamento. */
#[RequirePlatformAreas('OPERATIONS')]
class ReviewsController extends Controller
{
    public function __construct(private ModuleReviewService $reviews) {}

    #[RequirePlatform('platform.ops.read')]
    public function catalog()
    {
        return $this->reviews->catalog();
    }

    #[RequirePlatform('platform.ops.read')]
    public function list()
    {
        return $this->reviews->list((array) $this->query(Schemas::listReviews()));
    }

    #[RequirePlatform('platform.ops.write')]
    public function start()
    {
        $input = $this->body(Schemas::startReview());

        return $this->reviews->start($input['key'], $input['provider'] ?? null, $input['model'] ?? null, $input['effort'] ?? null);
    }

    #[RequirePlatform('platform.ops.read')]
    public function detail(string $id)
    {
        return $this->reviews->detail($id);
    }

    #[RequirePlatform('platform.ops.read')]
    public function diff(string $id)
    {
        return $this->reviews->diff($id, $this->query(Schemas::diff())['path']);
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function cancel(string $id)
    {
        return $this->reviews->cancel($id);
    }
}
