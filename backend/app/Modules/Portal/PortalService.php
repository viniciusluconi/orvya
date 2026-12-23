<?php

namespace App\Modules\Portal;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Http;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Pagination;
use App\Models\Activity;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Documents\DocumentEngine;
use App\Modules\Documents\Files;
use App\Modules\Financial\BillsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Portal do Cliente (portal.service.ts): tudo restrito ao contato da sessão. Recurso de outro contato ou escritório: 404. */
class PortalService
{
    private const CONTACT_FIELDS = ['id', 'name', 'kind', 'phones', 'emails', 'addresses'];

    public function __construct(
        private SettingsService $settings,
        private StorageService $storage,
        private AlertsService $alerts,
        private AuditService $audit,
        private DocumentEngine $engine,
    ) {}

    private function contactId(): string
    {
        $id = Ctx::get()->portalContactId;
        if (! $id) {
            throw Errors::notFound('Cadastro de cliente não encontrado. Procure o escritório.');
        }

        return $id;
    }

    /**
     * Processos do contato no portal: aqueles em que ele é parte marcada como cliente e, se o próprio cadastro é de
     * cliente, também aqueles em que é parte e nenhuma parte está marcada como cliente (processos importados ou vindos
     * da busca por OAB sem o cliente marcado, que o app já mostra no contato). Processo com outro cliente marcado não entra.
     */
    private function clientMatter(): \Closure
    {
        $contactId = $this->contactId();
        $isClient = (bool) Contact::query()->where('id', $contactId)->whereNull('deletedAt')->value('isClient');

        return static fn ($q) => $q->whereNull('deletedAt')->where(static function ($w) use ($contactId, $isClient) {
            $w->whereHas('parties', static fn ($p) => $p->where('contactId', $contactId)->where('isClient', true));
            if ($isClient) {
                $w->orWhere(static fn ($o) => $o->whereHas('parties', static fn ($p) => $p->where('contactId', $contactId))
                    ->whereDoesntHave('parties', static fn ($p) => $p->where('isClient', true)));
            }
        });
    }

    public function me(): array
    {
        $contactId = $this->contactId();
        $contact = Contact::query()->where('id', $contactId)->whereNull('deletedAt')->first(['id', 'name', 'kind']);
        $tenant = Tenant::admin()->find(Ctx::tenantId(), ['id', 'name']);
        $user = User::admin()->find(Ctx::userId(), ['name', 'email']);
        if (! $contact) {
            throw Errors::notFound('Cadastro de cliente não encontrado. Procure o escritório.');
        }

        return ['contact' => $contact, 'office' => $tenant, 'user' => $user];
    }

    /** @param array{limit?: int, cursor?: string} $q */
    public function matters(array $q = []): array
    {
        $base = Matter::query()->where($this->clientMatter());
        $limit = $q['limit'] ?? null;
        $offset = $limit ? Pagination::decodeCursor($q['cursor'] ?? null) : 0;
        $total = $limit ? (clone $base)->count() : null;
        $query = (clone $base)->orderBy('status')->orderByRaw('"lastMovementAt" DESC NULLS LAST')->orderByDesc('createdAt')->orderBy('id');
        if ($limit) {
            $query->offset($offset)->limit($limit + 1);
        }
        $rows = $query->get(['id', 'recordNumber', 'title', 'type', 'status', 'cnjNumber', 'actionType', 'courtDivision', 'courtForum', 'courtBranch', 'lastMovementAt', 'createdAt']);
        $sharedBy = $rows->isNotEmpty()
            ? Movement::query()->whereIn('matterId', $rows->pluck('id')->all())->where('shareWithClient', true)->select('matterId', Database::raw('count(*) as n'))->groupBy('matterId')->pluck('n', 'matterId')
            : collect();

        $items = $rows->map(static fn (Matter $r) => [
            ...$r->toArray(),
            'recordNumber' => Matters::formatMatterRecordNumber($r->recordNumber),
            'cnjFormatted' => $r->cnjNumber ? Validators::formatCnj($r->cnjNumber) : null,
            'sharedMovements' => (int) ($sharedBy[$r->id] ?? 0),
        ])->all();

        return $limit ? Pagination::toPage($items, $offset, $limit, $total) : $items;
    }

    public function matter(string $id): array
    {
        $m = Matter::query()->where('id', $id)->where($this->clientMatter())->first();
        if (! $m) {
            throw Errors::notFound('Processo não encontrado.');
        }
        $movements = Movement::query()->where('matterId', $m->id)->where('shareWithClient', true)->orderByDesc('occurredAt')->limit(200)->get(['id', 'occurredAt', 'contentHtml']);
        $hearings = Activity::query()->where('matterId', $m->id)->where('type', 'HEARING')->where('status', 'OPEN')->whereNull('deletedAt')->where('startAt', '>=', Carbon::now())
            ->orderBy('startAt')->get(['id', 'title', 'startAt', 'endAt', 'location', 'modality', 'meetingUrl']);
        $documents = Document::query()->where('matterId', $m->id)->where('shareWithClient', true)->whereNull('deletedAt')->orderByDesc('createdAt')
            ->get(['id', 'kind', 'description', 'fileName', 'mimeType', 'sizeBytes', 'url', 'createdAt']);
        $responsible = User::admin()->find($m->responsibleId, ['name']);

        return [
            'id' => $m->id,
            'recordNumber' => Matters::formatMatterRecordNumber($m->recordNumber),
            'title' => $m->title,
            'type' => $m->type,
            'status' => $m->status,
            'cnjNumber' => $m->cnjNumber,
            'cnjFormatted' => $m->cnjNumber ? Validators::formatCnj($m->cnjNumber) : null,
            'actionType' => $m->actionType,
            'court' => Matters::formatMatterCourt($m) ?: null,
            'subject' => $m->subject,
            'distributedAt' => $m->distributedAt,
            'lastMovementAt' => $m->lastMovementAt,
            'responsibleName' => $responsible?->name,
            'movements' => $movements,
            'hearings' => $hearings,
            'documents' => $documents->map(static fn ($d) => [...$d->toArray(), 'sizeBytes' => $d->sizeBytes !== null ? (int) $d->sizeBytes : null])->all(),
        ];
    }

    /**
     * Documentos compartilhados com o cliente que não aparecem na página de um processo: os ligados ao contato (sozinho
     * ou com um atendimento) e os de um processo em que ele não é cliente. Os demais ficam no cartão do processo.
     *
     * @return list<array<string, mixed>>
     */
    public function documents(): array
    {
        $contactId = $this->contactId();
        $clientMatters = Matter::query()->where($this->clientMatter())->pluck('id')->all();
        $rows = Document::query()->where('contactId', $contactId)->where('shareWithClient', true)->whereNull('deletedAt')
            ->where(static fn ($q) => $q->whereNull('matterId')->orWhereNotIn('matterId', $clientMatters))
            ->orderByDesc('createdAt')->limit(200)
            ->get(['id', 'kind', 'description', 'fileName', 'mimeType', 'sizeBytes', 'url', 'createdAt']);

        return $rows->map(static fn ($d) => [...$d->toArray(), 'sizeBytes' => $d->sizeBytes !== null ? (int) $d->sizeBytes : null])->all();
    }

    public function invoices(): array
    {
        $rows = Bill::query()->where('clientId', $this->contactId())->where('status', '!=', 'CANCELED')->orderByDesc('dueDate')->orderByDesc('number')
            ->get(['id', 'number', 'issueDate', 'dueDate', 'netValue', 'grossValue', 'status', 'paidAt', 'boletoUrl', 'chargeUrl', 'pixPayload', 'identificationField', 'chargeStatus'])->makeHidden('chargeStatus');
        // Fatura paga ou cobrança cancelada: sem boleto, link nem Pix, para o cliente não pagar o que não vale mais.
        $rows->reject(static fn (Bill $b) => $b->status !== 'PAID' && BillsService::chargeAwaitsPayment($b->chargeStatus))
            ->each(static fn (Bill $b) => $b->forceFill(['boletoUrl' => null, 'chargeUrl' => null, 'pixPayload' => null, 'identificationField' => null]));
        $today = Carbon::now('UTC')->startOfDay();

        return $rows->map(static fn (Bill $b) => [...$b->toArray(), 'overdue' => $b->status !== 'PAID' && ! $b->paidAt && $b->dueDate->lt($today)])->all();
    }

    public function news(): array
    {
        $global = $this->settings->get('portal.news', []);
        $office = $this->settings->get('portal.news.'.Ctx::tenantId(), []);
        $list = array_values(array_filter([...(is_array($office) ? $office : []), ...(is_array($global) ? $global : [])], static fn ($n) => is_array($n) && ! empty($n['title'])));
        $collator = collator_create('pt_BR');
        usort($list, static fn ($a, $b) => collator_compare($collator, (string) ($b['date'] ?? ''), (string) ($a['date'] ?? '')));

        return array_slice($list, 0, 50);
    }

    public function profile(): Contact
    {
        $c = Contact::query()->where('id', $this->contactId())->whereNull('deletedAt')->first(self::CONTACT_FIELDS);
        if (! $c) {
            throw Errors::notFound('Cadastro de cliente não encontrado.');
        }

        return $c;
    }

    public function updateProfile(array $b): Contact
    {
        $contactId = $this->contactId();
        $before = Contact::query()->where('id', $contactId)->whereNull('deletedAt')->first();
        if (! $before) {
            throw Errors::notFound('Cadastro de cliente não encontrado.');
        }
        $snapshot = ['phones' => $before->phones, 'emails' => $before->emails, 'addresses' => $before->addresses];
        $before->update(['phones' => $b['phones'], 'emails' => $b['emails'], 'addresses' => $b['addresses']]);
        $after = Contact::query()->where('id', $contactId)->first(self::CONTACT_FIELDS);
        $this->audit->log(['action' => 'portal.profile.update', 'entity' => 'Contact', 'entityId' => $contactId, 'before' => $snapshot, 'after' => $after->toArray()]);
        // Avisa os responsáveis pelos processos do cliente (categoria Portal do Cliente).
        // Responsável de cada processo: o usuário ou os membros da equipe responsável.
        $ids = array_values(array_unique(array_merge(...Matter::query()->where($this->clientMatter())->get(['responsibleId', 'responsibleTeamId'])
            ->map(static fn (Matter $m) => ActivityUtils::responsibleUserIds($m->responsibleId, $m->responsibleTeamId))->all())));
        if ($ids !== []) {
            try {
                $this->alerts->notify($ids, ['category' => 'CUSTOMER_PORTAL', 'title' => $before->name.' atualizou os dados de contato no Portal do Cliente', 'link' => "/app/contacts/$contactId"]);
            } catch (Throwable) {
                // o aviso não impede a atualização
            }
        }

        return $after;
    }

    public function download(string $id): mixed
    {
        $contactId = $this->contactId();
        $clientMatter = $this->clientMatter();
        $d = Document::query()->where('id', $id)->whereNull('deletedAt')->where('shareWithClient', true)
            ->where(static fn ($q) => $q->where('contactId', $contactId)->orWhereHas('matter', $clientMatter))
            ->first();
        if (! $d) {
            throw Errors::notFound('Documento não encontrado.');
        }
        // O download só é registrado (e avisado) depois que o arquivo está pronto: tentativa que falha não conta.
        if ($d->kind === 'LINK') {
            $this->recordDownload($d, $contactId);

            return redirect()->away($d->url ?? '/portal', 302);
        }
        if ($d->kind === 'STANDARD' && ! $d->storageKey) {
            $name = mb_substr((string) preg_replace('/[^\p{L}\p{N} _.-]/u', '', $d->description), 0, 80) ?: 'documento';
            $pdf = $this->engine->htmlToPdf($d->contentHtml ?? '', $d->description);
            $this->recordDownload($d, $contactId);

            return Http::sendFile($pdf, "$name.pdf", Http::PDF);
        }
        if (! $d->storageKey) {
            throw Errors::notFound('Arquivo não encontrado.');
        }
        try {
            $file = $this->storage->get($d->storageKey);
        } catch (Throwable) {
            throw Errors::notFound('Arquivo não encontrado no armazenamento.');
        }
        $this->recordDownload($d, $contactId);

        return Files::streamDownload($file, $d->fileName ?? 'arquivo', $d->mimeType);
    }

    /**
     * Registra o download pelo cliente (último download no documento e evento na auditoria) e avisa o responsável pelo
     * documento: um aviso por documento e cliente, na primeira vez (`dedupeKey`). Falha aqui não impede o download.
     */
    private function recordDownload(Document $d, string $contactId): void
    {
        try {
            Document::query()->where('id', $d->id)->toBase()->update(['clientDownloadedAt' => Carbon::now()]);
            $this->audit->log(['action' => 'portal.document.download', 'entity' => 'Document', 'entityId' => $d->id, 'after' => ['contactId' => $contactId]]);
            $name = Contact::query()->where('id', $contactId)->value('name') ?? 'O cliente';
            $link = $d->matterId ? "/app/matters/{$d->matterId}?tab=documents" : ($d->contactId ? "/app/contacts/{$d->contactId}/documents" : '/app/documents');
            $this->alerts->notify($d->responsibleId, [
                'category' => 'CUSTOMER_PORTAL',
                'title' => mb_substr("$name baixou o documento: {$d->description}", 0, 200),
                'body' => 'Download pelo Portal do Cliente.',
                'link' => $link,
                'prefKey' => 'clientViewed',
                'dedupeKey' => "portal-download:{$d->id}:$contactId",
                // Só avisa se o responsável ainda vê o documento (processo privado ou de equipe).
                'documentId' => $d->id,
            ]);
        } catch (Throwable $e) {
            Log::warning("Download do documento {$d->id} pelo Portal não registrado: {$e->getMessage()}");
        }
    }
}
