<?php

namespace App\Modules\Captain\Knowledge;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/**
 * Base de conhecimento do Assistente no app do escritório: assistentes, documentos, perguntas e cenários.
 *
 * Quem cadastra é administrador do escritório (`admin.access`); a consulta pelo Assistente acontece pela ferramenta
 * `buscar_na_base`, com as permissões de quem pergunta.
 */
#[RequireOffice('admin.access')]
class KnowledgeController extends Controller
{
    public function __construct(
        private AssistantService $assistants,
        private DocumentService $documents,
        private ResponseService $responses,
    ) {}

    // ---------- Assistentes ----------

    public function assistants()
    {
        return $this->assistants->list();
    }

    #[HttpCode(201)]
    public function createAssistant()
    {
        return $this->assistants->create($this->body(Schemas::assistant(true)));
    }

    public function updateAssistant(string $id)
    {
        return $this->assistants->update($id, $this->body(Schemas::assistant(false)));
    }

    #[HttpCode(200)]
    public function setDefaultAssistant(string $id)
    {
        return $this->assistants->setDefault($id);
    }

    #[HttpCode(204)]
    public function removeAssistant(string $id)
    {
        $this->assistants->delete($id);
    }

    // ---------- Cenários ----------

    public function scenarios(string $assistantId)
    {
        return ['items' => $this->assistants->scenarios($assistantId)];
    }

    #[HttpCode(201)]
    public function createScenario(string $assistantId)
    {
        return $this->assistants->createScenario($assistantId, $this->body(Schemas::scenario(true)));
    }

    public function updateScenario(string $id)
    {
        return $this->assistants->updateScenario($id, $this->body(Schemas::scenario(false)));
    }

    #[HttpCode(204)]
    public function removeScenario(string $id)
    {
        $this->assistants->deleteScenario($id);
    }

    // ---------- Documentos ----------

    public function documents(string $assistantId)
    {
        return $this->documents->list($assistantId, $this->query(Schemas::documentQuery()));
    }

    #[HttpCode(201)]
    public function createDocument(string $assistantId)
    {
        return $this->documents->create($assistantId, $this->body(Schemas::document()));
    }

    public function updateDocument(string $id)
    {
        return $this->documents->update($id, $this->body(Schemas::documentPatch()));
    }

    #[HttpCode(200)]
    public function reindexDocument(string $id)
    {
        return $this->documents->reindex($id);
    }

    #[HttpCode(204)]
    public function removeDocument(string $id)
    {
        $this->documents->delete($id);
    }

    // ---------- Perguntas e respostas ----------

    public function responses(string $assistantId)
    {
        return $this->responses->list($assistantId, $this->query(Schemas::responseQuery()));
    }

    #[HttpCode(201)]
    public function createResponse(string $assistantId)
    {
        return $this->responses->create($assistantId, $this->body(Schemas::response(true)));
    }

    public function updateResponse(string $id)
    {
        return $this->responses->update($id, $this->body(Schemas::response(false)));
    }

    #[HttpCode(200)]
    public function approveResponse(string $id)
    {
        return $this->responses->approve($id);
    }

    #[HttpCode(200)]
    public function rejectResponse(string $id)
    {
        return $this->responses->reject($id);
    }

    #[HttpCode(204)]
    public function removeResponse(string $id)
    {
        $this->responses->delete($id);
    }
}
