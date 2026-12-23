<?php

namespace App\Modules\Consultations;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use Illuminate\Http\Request;

/** Atendimentos (consultations.controller.ts). */
class ConsultationsController extends Controller
{
    public function __construct(private ConsultationsService $svc) {}

    public function list()
    {
        return $this->svc->list($this->query(Schemas::listQuery()));
    }

    public function create()
    {
        return $this->svc->create($this->body(Schemas::create()));
    }

    public function get(string $id)
    {
        return $this->svc->get($id);
    }

    /** `If-Match` leva a `version` do atendimento aberto: se alguém o alterou depois, responde 409 em vez de sobrescrever. */
    public function update(Request $request, string $id)
    {
        return $this->svc->update($id, $this->body(Schemas::update()), $request->header('if-match'));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }

    #[HttpCode(200)]
    public function close(string $id)
    {
        return $this->svc->setStatus($id, 'CLOSED');
    }

    #[HttpCode(200)]
    public function reopen(string $id)
    {
        return $this->svc->setStatus($id, 'ACTIVE');
    }

    public function waiting(string $id)
    {
        return $this->svc->setWaiting($id, $this->body(Schemas::waiting())['waitingOn']);
    }

    public function addNote(string $id)
    {
        return $this->svc->addNote($id, $this->body(Schemas::note()));
    }

    /** `If-Match` leva a `version` do registro aberto, como no atendimento. */
    public function updateNote(Request $request, string $id, string $nid)
    {
        return $this->svc->updateNote($id, $nid, $this->body(Schemas::note()), $request->header('if-match'));
    }

    public function removeNote(string $id, string $nid)
    {
        return $this->svc->removeNote($id, $nid);
    }

    #[HttpCode(200)]
    public function convert(string $id)
    {
        return $this->svc->convert($id, $this->body(Schemas::convert())['type']);
    }

    public function report(string $id)
    {
        ['buf' => $buf, 'name' => $name] = $this->svc->report($id);

        return Http::sendFile($buf, $name, Http::PDF);
    }
}
