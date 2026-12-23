<?php

namespace App\Modules\Documents;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Http\UploadFile;
use App\Core\Shared\DocumentVariables;
use Illuminate\Http\Request;

/** Modelos de documento (DocumentTemplatesController de documents.controller.ts). */
class DocumentTemplatesController extends Controller
{
    private const MAX_TEMPLATE = 10 * 1024 * 1024;

    public function __construct(private TemplatesService $templates, private DocumentEngine $engine) {}

    private static function firstFile(Request $request): ?UploadFile
    {
        return Files::anyFiles($request, self::MAX_TEMPLATE, 1)[0]['file'] ?? null;
    }

    /** Campos do multipart: `customVariables` chega como texto JSON; o que não for JSON válido vira null e é recusado pelo esquema. */
    private function docxInput(Request $request): array
    {
        $body = (array) self::rawBody($request);
        if (is_string($body['customVariables'] ?? null)) {
            $decoded = json_decode($body['customVariables'], true);
            $body['customVariables'] = json_last_error() === JSON_ERROR_NONE ? $decoded : null;
        }

        return self::validated(Schemas::docxTemplate(), $body);
    }

    public function list()
    {
        return $this->templates->list();
    }

    public function variables()
    {
        return $this->templates->variables();
    }

    public function capabilities()
    {
        return ['pdfAvailable' => $this->engine->pdfAvailable()];
    }

    public function docxVariables()
    {
        return DocumentVariables::DOCUMENT_VARIABLE_GROUPS;
    }

    public function previewTitle()
    {
        return $this->templates->previewTitle($this->body(Schemas::generatedDocument()));
    }

    /** Campos do modelo sem dado no cadastro, para a pessoa ver antes de salvar o documento. */
    #[HttpCode(200)]
    public function missing()
    {
        return ['missing' => $this->templates->missing($this->body(Schemas::generatedDocument()))];
    }

    public function validate(Request $request)
    {
        return $this->templates->inspect(self::firstFile($request));
    }

    public function createDocx(Request $request)
    {
        $file = self::firstFile($request);

        return $this->templates->saveDocx($this->docxInput($request), $file);
    }

    public function order()
    {
        return $this->templates->reorder($this->body(Schemas::documentTemplateOrder())['ids']);
    }

    public function updateDocx(Request $request, string $id)
    {
        $file = self::firstFile($request);

        return $this->templates->saveDocx($this->docxInput($request), $file, $id);
    }

    public function duplicate(string $id)
    {
        return $this->templates->duplicate($id);
    }

    public function download(string $id)
    {
        return $this->templates->download($id);
    }

    public function get(string $id)
    {
        return $this->templates->get($id);
    }

    /** Pré-visualização do modelo com as variáveis preenchidas (passo 2 do documento padrão). */
    #[HttpCode(200)]
    public function render(string $id)
    {
        return $this->templates->render($id, $this->body(Schemas::documentRender()));
    }

    public function create()
    {
        return $this->templates->create($this->body(Schemas::documentTemplate()));
    }

    public function update(string $id)
    {
        return $this->templates->update($id, $this->body(Schemas::documentTemplate()));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->templates->remove($id);
    }
}
