<?php

namespace App\Modules\Matters;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Http\Http;

/** Valores do processo (matérias, correção, provisão) e tabela de referência (demands.controller.ts). */
class DemandsController extends Controller
{
    public function __construct(private DemandsService $svc) {}

    public function types()
    {
        return $this->svc->referenceTypes();
    }

    public function list(string $id)
    {
        return $this->svc->list($id);
    }

    public function export(string $id)
    {
        ['buf' => $buf, 'name' => $name] = $this->svc->exportXlsx($id);

        return Http::sendFile($buf, $name, Http::XLSX);
    }

    #[HttpCode(200)]
    public function recalc(string $id)
    {
        return $this->svc->recalculate($id);
    }

    public function create(string $id)
    {
        return $this->svc->create($id, MattersUtil::zb(Schemas::demand(), Controller::rawBody(request())));
    }

    public function update(string $id, string $did)
    {
        return $this->svc->update($id, $did, MattersUtil::zb(Schemas::demand(), Controller::rawBody(request())));
    }

    #[HttpCode(204)]
    public function remove(string $id, string $did)
    {
        $this->svc->remove($id, $did);
    }
}
