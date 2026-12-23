<?php

namespace App\Modules\Contacts;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Services\AuditService;
use App\Core\Support\SheetTemplate;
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
        $file = $this->uploaded('file', 5 * 1024 * 1024);
        $mapping = self::mapping();

        // Contatos cadastrados pela planilha entram no histórico com a origem "importação".
        return AuditService::as('IMPORT', fn () => $this->svc->importCsv($file, $mapping));
    }

    /** Prévia da planilha para o passo de mapeamento das colunas. */
    #[HttpCode(200)]
    public function importPreview()
    {
        return $this->svc->importPreview($this->uploaded('file', 5 * 1024 * 1024));
    }

    /** Planilha de exemplo (CSV ou XLSX). */
    public function importTemplate()
    {
        $format = request()->query('format') === 'csv' ? 'csv' : 'xlsx';
        $file = SheetTemplate::build($format, ['nome', 'tipo', 'cliente', 'cpf_cnpj', 'email', 'telefone'], [
            ['Maria da Silva', 'PF', 'sim', '529.982.247-25', 'maria@exemplo.com.br', '(11) 98765-4321'],
            ['Exemplo Comércio Ltda', 'PJ', 'não', '11.222.333/0001-81', 'contato@exemplo.com.br', '(11) 3333-4444'],
        ]);

        return Http::sendFile($file, "modelo-contatos.$format", $format === 'csv' ? Http::CSV : Http::XLSX);
    }

    /**
     * Colunas escolhidas na tela (campo → índice), enviadas como JSON no campo `mapping` do formulário.
     *
     * @return array<string, mixed>|null
     */
    public static function mapping(): ?array
    {
        $raw = request()->input('mapping');
        if (! is_string($raw) || $raw === '') {
            return null;
        }
        $decoded = json_decode($raw, true);

        return is_array($decoded) ? $decoded : null;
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

    /** `If-Match` leva o `updatedAt` da ficha aberta: se alguém a alterou depois, responde 409 em vez de sobrescrever. */
    public function update(Request $request, string $id)
    {
        return $this->svc->update($id, $this->body(Schemas::contact()), $request->header('if-match'));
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
        return $this->svc->related($id, $kind, $this->query(Schemas::related()));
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
