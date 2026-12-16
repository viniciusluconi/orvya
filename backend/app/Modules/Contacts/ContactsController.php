<?php

namespace App\Modules\Contacts;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Modules\Matters\RecordPeek;
use Illuminate\Http\Request;

/** Contatos (contacts.controller.ts). */
class ContactsController extends Controller
{
    public function __construct(private ContactsService $svc, private ContactDuplicates $duplicates) {}

    public function list()
    {
        return $this->svc->list($this->query(Schemas::query()));
    }

    public function export()
    {
        return Http::sendFile($this->svc->exportXlsx($this->query(Schemas::query())), 'contatos-'.Http::stamp().'.xlsx', Http::XLSX);
    }

    #[HttpCode(200)]
    public function import()
    {
        return $this->svc->importCsv($this->uploaded('file', 5 * 1024 * 1024));
    }

    /** Aviso do cadastro: contatos com o mesmo CPF/CNPJ, e-mail ou telefone (não bloqueia). */
    public function duplicates()
    {
        $q = $this->query(Schemas::duplicates());

        return $this->duplicates->find($q['document'] ?? null, $q['email'] ?? null, $q['phone'] ?? null, $q['excludeId'] ?? null);
    }

    /** "Possíveis duplicados": pares parecidos, para abrir a mesclagem. */
    public function duplicatePairs()
    {
        return ['items' => $this->duplicates->pairs()];
    }

    #[HttpCode(200)]
    public function merge()
    {
        return $this->svc->merge($this->body(Schemas::merge()));
    }

    public function create(Request $request)
    {
        return $this->svc->create($this->body(Schemas::contact()), $request->header('idempotency-key'));
    }

    #[HttpCode(200)]
    public function batch()
    {
        return $this->svc->batch($this->body(Schemas::batch()));
    }

    public function get(string $id)
    {
        return $this->svc->get($id);
    }

    /** Linha que se expande na lista: processos e cobranças em aberto. */
    public function peek(string $id)
    {
        return app(RecordPeek::class)->contact($id);
    }

    public function update(string $id)
    {
        return $this->svc->update($id, $this->body(Schemas::contact()));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }

    public function summary(string $id)
    {
        return $this->svc->summary($id);
    }

    /** Listas das abas do detalhe: matters | consultations | documents | expenses | honoraries. */
    public function related(string $id, string $kind)
    {
        return $this->svc->related($id, $kind);
    }

    public function notifications(string $id)
    {
        return $this->svc->notifications($id);
    }

    public function addNotification(string $id)
    {
        return $this->svc->addNotification($id, $this->body(Schemas::notification()));
    }

    #[HttpCode(204)]
    public function removeNotification(string $id, string $nid)
    {
        $this->svc->removeNotification($id, $nid);
    }
}
