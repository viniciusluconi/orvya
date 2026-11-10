<?php

namespace App\Modules\Documents;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use Illuminate\Http\Request;

/** Documentos (documents.controller.ts). */
class DocumentsController extends Controller
{
    private const MAX_FILE = 25 * 1024 * 1024;

    public function __construct(private DocumentsService $docs) {}

    public function list()
    {
        return $this->docs->list($this->query(Schemas::documentListQuery()));
    }

    /** Upload múltiplo (campo `files` ou `file`) + descrição e vínculos. */
    public function upload(Request $request)
    {
        $files = array_filter(Files::anyFiles($request, self::MAX_FILE, 20), static fn (array $f) => $f['fieldname'] === 'files' || $f['fieldname'] === 'file' || str_starts_with($f['fieldname'], 'files'));
        $fields = $this->body(Schemas::documentFileFields(), $request);

        return $this->docs->createFiles(array_column($files, 'file'), $fields);
    }

    public function link()
    {
        return $this->docs->createLink($this->body(Schemas::documentLink()));
    }

    public function draft()
    {
        return $this->docs->createDraft($this->body(Schemas::documentDraft()));
    }

    public function fromTemplate()
    {
        return $this->docs->createFromTemplate($this->body(Schemas::documentFromTemplate()));
    }

    public function generate()
    {
        return $this->docs->generate($this->body(Schemas::generatedDocument()));
    }

    public function batch()
    {
        return $this->docs->batch($this->body(Schemas::documentBatch()));
    }

    public function get(string $id)
    {
        return $this->docs->get($id);
    }

    public function replaceFile(Request $request, string $id)
    {
        $file = Files::anyFiles($request, self::MAX_FILE, 1)[0]['file'] ?? null;

        return $this->docs->replaceFile($id, $file, $this->body(Schemas::documentUpdate(), $request));
    }

    public function update(string $id)
    {
        return $this->docs->update($id, $this->body(Schemas::documentUpdate()));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->docs->remove($id);
    }

    public function download(string $id)
    {
        return $this->docs->download($id);
    }

    public function export(string $id)
    {
        return $this->docs->export($id, $this->query(Schemas::documentExportQuery())['format']);
    }
}
