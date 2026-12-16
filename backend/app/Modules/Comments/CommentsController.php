<?php

namespace App\Modules\Comments;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** Comentários com @menção (processo, atendimento e contato) e "Seguir" (processo e atendimento). */
class CommentsController extends Controller
{
    public function __construct(private CommentsService $svc) {}

    public function list()
    {
        $q = $this->query(Schemas::ref());

        return $this->svc->list($q['entity'], $q['id']);
    }

    #[RequireOffice('records.create')]
    public function create()
    {
        return $this->svc->create($this->body(Schemas::comment()));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }

    public function followState()
    {
        $q = $this->query(Schemas::ref(Schemas::FOLLOWABLE));

        return $this->svc->followState($q['entity'], $q['id']);
    }

    #[HttpCode(200)]
    public function follow()
    {
        $b = $this->body(Schemas::ref(Schemas::FOLLOWABLE));

        return $this->svc->follow($b['entity'], $b['id'], true);
    }

    public function unfollow()
    {
        $q = $this->query(Schemas::ref(Schemas::FOLLOWABLE));

        return $this->svc->follow($q['entity'], $q['id'], false);
    }
}
