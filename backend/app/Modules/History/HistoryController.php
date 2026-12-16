<?php

namespace App\Modules\History;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;

/** Histórico de cada campo das fichas de contato, processo, atendimento e lançamento, com "Restaurar". */
class HistoryController extends Controller
{
    public function __construct(private HistoryService $svc) {}

    public function list(string $entity, string $id)
    {
        $field = request()->query('field');

        return $this->svc->list(Controller::validated(Schemas::entity(), $entity), $id, is_string($field) && $field !== '' ? $field : null);
    }

    #[HttpCode(200)]
    public function restore(string $entity, string $id)
    {
        $b = $this->body(Schemas::restore());

        return $this->svc->restore(Controller::validated(Schemas::entity(), $entity), $id, $b['auditId'], $b['field']);
    }
}
