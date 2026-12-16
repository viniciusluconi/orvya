<?php

namespace App\Modules\Messages;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** Mensagens ao cliente (ficha do contato e do processo) e modelos do escritório (Configurações). */
class MessagesController extends Controller
{
    public function __construct(private MessagesService $svc) {}

    public function templates()
    {
        return $this->svc->listTemplates();
    }

    #[RequireOffice('admin.access')]
    public function createTemplate()
    {
        return $this->svc->createTemplate($this->body(Schemas::template()));
    }

    #[RequireOffice('admin.access')]
    public function updateTemplate(string $id)
    {
        return $this->svc->updateTemplate($id, $this->body(Schemas::template()));
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(204)]
    public function removeTemplate(string $id)
    {
        $this->svc->removeTemplate($id);
    }

    public function list()
    {
        return $this->svc->list($this->query(Schemas::listQuery()));
    }

    public function context()
    {
        $q = $this->query(Schemas::contextQuery());

        return $this->svc->context($q['contactId'], $q['matterId'] ?? null);
    }

    #[HttpCode(200)]
    public function render()
    {
        return $this->svc->render($this->body(Schemas::render()));
    }

    #[RequireOffice('records.create')]
    public function email()
    {
        return $this->svc->sendEmail($this->body(Schemas::email()));
    }

    #[RequireOffice('records.create')]
    public function whatsapp()
    {
        return $this->svc->whatsapp($this->body(Schemas::whatsapp()));
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(204)]
    public function optIn()
    {
        $this->svc->optIn($this->body(Schemas::optIn())['contactId']);
    }
}
