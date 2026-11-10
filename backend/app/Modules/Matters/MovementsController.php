<?php

namespace App\Modules\Matters;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;

/** Históricos do processo e Histórico global (movements.controller.ts). */
class MovementsController extends Controller
{
    public function __construct(private MovementsService $svc) {}

    public function global()
    {
        return $this->svc->listGlobal($this->query(Schemas::movementsQuery()));
    }

    public function list(string $id)
    {
        return $this->svc->listForMatter($id, $this->query(Schemas::movementsQuery()));
    }

    public function position(string $id, string $mid)
    {
        return $this->svc->positionInMatter($id, $mid, $this->query(Schemas::movementPositionQuery()));
    }

    public function create(string $id)
    {
        return $this->svc->create($id, MattersUtil::zb(Schemas::movement(), Controller::rawBody(request())));
    }

    public function update(string $id, string $mid)
    {
        return $this->svc->update($id, $mid, MattersUtil::zb(Schemas::movement(), Controller::rawBody(request())));
    }

    #[HttpCode(204)]
    public function remove(string $id, string $mid)
    {
        $this->svc->remove($id, $mid);
    }
}
