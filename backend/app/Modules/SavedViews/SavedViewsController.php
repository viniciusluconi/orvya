<?php

namespace App\Modules\SavedViews;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;

/** Visões salvas das listas: abas acima da tabela em Contatos, Processos, Atendimentos, Tarefas e Cobranças. */
class SavedViewsController extends Controller
{
    public function __construct(private SavedViewsService $svc) {}

    public function list()
    {
        return $this->svc->list($this->query(Schemas::module())['module']);
    }

    #[HttpCode(201)]
    public function create()
    {
        return $this->svc->create($this->body(Schemas::create()));
    }

    public function update(string $id)
    {
        return $this->svc->update($id, $this->body(Schemas::update()));
    }

    #[HttpCode(201)]
    public function duplicate(string $id)
    {
        return $this->svc->duplicate($id);
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }

    public function order()
    {
        $b = $this->body(Schemas::order());

        return ['ids' => $this->svc->order($b['module'], $b['ids'])];
    }
}
