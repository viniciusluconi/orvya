<?php

namespace App\Modules\Matters;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;

/** Históricos do processo e Histórico global (movements.controller.ts). */
class MovementsController extends Controller
{
    public function __construct(private MovementsService $svc, private CourtDocuments $documents) {}

    /** Documentos do andamento no tribunal (TJPR), lidos agora; `?fresh=1` ignora a lista em cache. */
    public function courtDocuments(string $id, string $mid)
    {
        return $this->documents->list($id, $mid, request()->boolean('fresh'));
    }

    /** Documentos de vários andamentos do processo (`?movements=id1,id2`), numa abertura do tribunal por processo. */
    public function courtDocumentsMany(string $id)
    {
        $ids = array_values(array_filter(explode(',', (string) request()->query('movements', '')), static fn (string $v) => $v !== '' && strlen($v) <= 64));

        return $this->documents->listMany($id, $ids);
    }

    /** Um documento do andamento, aberto no tribunal e devolvido sem gravar. */
    public function courtDocument(string $id, string $mid, string $did)
    {
        return $this->documents->open($id, $mid, $did);
    }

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

    /** `If-Match` leva a `version` do andamento aberto: se alguém o alterou depois, responde 409 com a versão atual em vez de sobrescrever. */
    public function update(string $id, string $mid)
    {
        return $this->svc->update($id, $mid, MattersUtil::zb(Schemas::movement(), Controller::rawBody(request())), request()->header('if-match'));
    }

    #[HttpCode(204)]
    public function remove(string $id, string $mid)
    {
        $this->svc->remove($id, $mid);
    }
}
