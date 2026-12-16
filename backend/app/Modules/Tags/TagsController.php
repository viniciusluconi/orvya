<?php

namespace App\Modules\Tags;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** Etiquetas do escritório: cadastro nas Configurações e aplicação nos contatos, processos e atendimentos. */
class TagsController extends Controller
{
    public function __construct(private TagsService $svc) {}

    public function list()
    {
        return $this->svc->list();
    }

    #[RequireOffice('admin.access')]
    public function create()
    {
        return $this->svc->create($this->body(Schemas::tag()));
    }

    #[RequireOffice('admin.access')]
    public function update(string $id)
    {
        return $this->svc->update($id, $this->body(Schemas::tag()));
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }

    public function assign()
    {
        $b = $this->body(Schemas::assign());

        return ['tagIds' => $this->svc->assign($b['entity'], $b['id'], $b['tagIds'])];
    }

    #[HttpCode(200)]
    public function apply()
    {
        return $this->svc->apply($this->body(Schemas::apply()));
    }
}
