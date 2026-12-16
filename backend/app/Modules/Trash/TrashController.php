<?php

namespace App\Modules\Trash;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Validation\Z;

/** Lixeira de contatos, processos e atendimentos. */
class TrashController extends Controller
{
    public function __construct(private TrashService $svc) {}

    public function list()
    {
        return $this->svc->list($this->query(Z::object(['type' => Z::enum(TrashService::TYPES)]))['type']);
    }

    #[HttpCode(200)]
    public function restore(string $type, string $id)
    {
        return $this->svc->restore(Controller::validated(Z::enum(TrashService::TYPES), $type), $id);
    }
}
