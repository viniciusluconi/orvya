<?php

namespace App\Modules\Calculations;

use App\Core\Http\Controller;
use App\Core\Http\Http;

/** Cálculos do escritório (calculations.controller.ts). O motor valida o corpo, por isso `compute`, `pdf`, `create` e `update` recebem o JSON cru. */
class CalculationsController extends Controller
{
    public function __construct(private CalculationsService $service) {}

    public function list()
    {
        return $this->service->list($this->query(Schemas::calculationList()));
    }

    public function indices()
    {
        return $this->service->indices();
    }

    public function compute()
    {
        return $this->service->compute(Controller::rawBody(request()));
    }

    /** `@Post() + @Res()` no NestJS responde 201 mesmo enviando o arquivo. */
    public function previewPdf()
    {
        $f = $this->service->pdf(null, Controller::rawBody(request()));

        return Http::sendFile($f['bytes'], $f['name'], Http::PDF)->setStatusCode(201);
    }

    public function create()
    {
        return $this->service->create(Controller::rawBody(request()));
    }

    public function get(string $id)
    {
        return $this->service->get($id);
    }

    public function update(string $id)
    {
        return $this->service->update($id, Controller::rawBody(request()));
    }

    public function remove(string $id)
    {
        return $this->service->remove($id);
    }

    public function run(string $id)
    {
        return $this->service->run($id);
    }

    public function duplicate(string $id)
    {
        return $this->service->duplicate($id);
    }

    public function pdf(string $id)
    {
        $f = $this->service->pdf($id);

        return Http::sendFile($f['bytes'], $f['name'], Http::PDF);
    }

    public function save(string $id)
    {
        return $this->service->savePdf($id);
    }
}
