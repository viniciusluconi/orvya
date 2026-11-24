<?php

namespace App\Modules\Rgps;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Http\Http;

/**
 * Cálculos previdenciários do escritório (RGPS Benefícios, RGPS Atrasados e valor da causa), Meus cálculos e as
 * utilidades (leitura de documentos, tempo especial, tabelas e segmentador de PDF). Só com o plano incluindo Cálculos
 * e a funcionalidade `rgpsCalculations` liberada para o escritório.
 */
class RgpsController extends Controller
{
    public function __construct(private RgpsCalculationsService $calculations, private RgpsToolsService $tools) {}

    public function status()
    {
        return $this->calculations->status();
    }

    public function list()
    {
        return $this->calculations->list($this->query(Schemas::listQuery()));
    }

    public function library()
    {
        return $this->calculations->library($this->query(Schemas::libraryQuery()));
    }

    public function create()
    {
        return $this->calculations->create($this->body(Schemas::calculation()));
    }

    public function get(string $id)
    {
        return $this->calculations->get($id);
    }

    public function update(string $id)
    {
        return $this->calculations->update($id, $this->body(Schemas::calculation()));
    }

    public function remove(string $id)
    {
        return $this->calculations->remove($id);
    }

    public function duplicate(string $id)
    {
        return $this->calculations->duplicate($id);
    }

    #[HttpCode(200)]
    public function run(string $id)
    {
        return $this->calculations->run($id);
    }

    public function pdf(string $id, string $part)
    {
        $file = $this->calculations->pdf($id, $this->param(Schemas::pdfPart(), $part));

        return Http::sendFile($file['bytes'], $file['name'], Http::PDF);
    }

    public function savePdf(string $id, string $part)
    {
        return $this->calculations->savePdf($id, $this->param(Schemas::pdfPart(), $part));
    }

    /** Envio de documento para leitura pela Fábrica; não grava nada no escritório até a pessoa usar o resultado. */
    #[AllowReadOnly]
    #[HttpCode(202)]
    public function startReading(string $type)
    {
        return $this->tools->startReading($this->param(Schemas::readingType(), $type), $this->uploaded('file', RgpsCatalog::READING_MAX_BYTES + 1));
    }

    public function reading(string $id)
    {
        return $this->tools->reading($id);
    }

    public function specialTime()
    {
        return $this->tools->specialTime($this->query(Schemas::specialTime()));
    }

    public function table(string $table)
    {
        return $this->tools->table($this->param(Schemas::table(), $table), $this->query(Schemas::tableQuery()));
    }

    /** Segmentador de PDF: devolve o arquivo na hora, sem gravar nada. */
    #[AllowReadOnly]
    #[HttpCode(200)]
    public function splitPdf()
    {
        $file = $this->uploaded('file', 80 * 1024 * 1024 + 1);
        $ranges = $this->body(Schemas::pdfSplit())['ranges'];
        $out = $this->tools->splitPdf($file, $ranges);

        return Http::sendFile($out['bytes'], $out['name'], $out['contentType']);
    }
}
