<?php

namespace App\Modules\Plans;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Shared\Schemas\Common;

/** Planos e add-ons no Super Admin (doc 05 §4.5, §7.2). */
#[RequirePlatformAreas('BILLING')]
class PlansAdminController extends Controller
{
    public function __construct(private PlansService $plans) {}

    #[RequirePlatform('platform.read')]
    public function list()
    {
        return $this->plans->adminList((array) $this->query(Common::flatQuerySchema()));
    }

    #[RequirePlatform('platform.billing.write')]
    public function create()
    {
        return $this->plans->create($this->body(Schemas::planInput()));
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(204)]
    public function reorder()
    {
        $this->plans->reorder($this->body(Schemas::planReorder())['ids']);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function previewReprice(string $id)
    {
        return $this->plans->previewReprice($id, $this->body(Schemas::repricePreview())['prices']);
    }

    #[RequirePlatform('platform.read')]
    public function repriceStatus(string $id, string $runId)
    {
        return $this->plans->repriceStatus($id, $runId);
    }

    #[RequirePlatform('platform.billing.write')]
    public function resumeReprice(string $id, string $runId)
    {
        return $this->plans->enqueueReprice($id, $runId);
    }

    #[RequirePlatform('platform.read')]
    public function get(string $id)
    {
        return $this->plans->get($id);
    }

    #[RequirePlatform('platform.billing.write')]
    public function update(string $id)
    {
        return $this->plans->update($id, $this->body(Schemas::planUpdate()));
    }

    #[RequirePlatform('platform.billing.write')]
    public function duplicate(string $id)
    {
        $b = $this->body(Schemas::planDuplicate());

        return $this->plans->duplicate($id, $b['code'] ?? null, $b['name']);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(200)]
    public function archive(string $id)
    {
        return $this->plans->archive($id);
    }

    #[RequirePlatform('platform.billing.write')]
    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->plans->remove($id);
    }
}
