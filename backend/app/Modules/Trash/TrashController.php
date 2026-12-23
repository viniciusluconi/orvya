<?php

namespace App\Modules\Trash;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Validation\Z;

/** Lixeira de contatos, processos, atendimentos e documentos. */
class TrashController extends Controller
{
    public function __construct(private TrashService $svc) {}

    public function list()
    {
        $q = $this->query(Z::object([
            'type' => Z::enum(TrashService::TYPES),
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->optional(),
            'cursor' => Z::string()->optional(),
        ]));

        return $this->svc->list($q['type'], $q['limit'] ?? null, $q['cursor'] ?? null);
    }

    #[HttpCode(200)]
    public function restore(string $type, string $id)
    {
        return $this->svc->restore(Controller::validated(Z::enum(TrashService::TYPES), $type), $id);
    }
}
