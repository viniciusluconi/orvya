<?php

namespace App\Modules\Consultations;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\FieldHistory;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Core\Support\Reports;
use App\Core\Support\Sanitize;
use App\Models\Consultation;
use App\Models\ConsultationNote;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Tags\TagsService;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Carbon;

/** Atendimentos: conversas e reuniões com clientes registradas em linha do tempo. */
class ConsultationsService
{
    public function __construct(private AuditService $audit) {}

    /** @param iterable<string|null> $ids @return array<string, string> */
    private function userNames(iterable $ids): array
    {
        $uniq = array_values(array_unique(array_filter([...$ids], Js::truthy(...))));
        if ($uniq === []) {
            return [];
        }

        return User::admin()->whereIn('id', $uniq)->pluck('name', 'id')->all();
    }

    /** @param list<string> $ids @return array<string, string> */
    private function contactNames(array $ids): array
    {
        $uniq = array_values(array_unique($ids));
        if ($uniq === []) {
            return [];
        }

        return Contact::query()->whereIn('id', $uniq)->pluck('name', 'id')->all();
    }

    /** Processo vinculado precisa ser visível ao usuário (mesma regra da lista de processos). */
    private function visibleMatter(string $matterId): ?Matter
    {
        return Matter::query()->where('id', $matterId)->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->first(['id', 'title', 'type']);
    }

    /** Antes e depois de cada campo alterado, para o histórico da ficha. @param array<string, mixed> $previous */
    private function auditChanges(string $id, array $previous): void
    {
        [$old, $new] = FieldHistory::changes('Consultation', $previous, FieldHistory::snapshot('Consultation', Consultation::query()->findOrFail($id)));
        if ($new !== []) {
            $this->audit->log(['action' => 'consultation.update', 'entity' => 'Consultation', 'entityId' => $id, 'before' => $old, 'after' => $new]);
        }
    }

    private function updateRow(string $id, array $data): void
    {
        if (Consultation::query()->where('id', $id)->update($data) === 0) {
            throw (new ModelNotFoundException)->setModel(Consultation::class, [$id]);
        }
    }

    public function list(array $q): array
    {
        $member = Ctx::member();
        $visible = static fn ($c) => $c->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($member));
        $term = Js::trim((string) ($q['q'] ?? ''));
        $where = static function ($w) use ($q, $visible, $term) {
            $w->where($visible);
            if ($q['status'] !== 'ALL') {
                $w->where('status', $q['status']);
            }
            if (Js::truthy($q['clientId'] ?? null)) {
                $w->whereRaw('? = ANY("clientIds")', [$q['clientId']]);
            }
            if (Js::truthy($q['matterId'] ?? null)) {
                $w->where('matterId', $q['matterId']);
            }
            // A espera só vale no atendimento ativo: o encerrado não aguarda ninguém.
            if (($q['waitingOn'] ?? null) === 'NONE') {
                $w->where('status', 'ACTIVE')->whereNull('waitingOn');
            } elseif (Js::truthy($q['waitingOn'] ?? null)) {
                $w->where('status', 'ACTIVE')->where('waitingOn', $q['waitingOn']);
            }
            TagsService::filter($w, $q['tagIds'] ?? []);
            if (($q['mine'] ?? false) === true) {
                $w->where('responsibleId', Ctx::userId());
            }
            if (Js::truthy($q['from'] ?? null)) {
                $w->where('createdAt', '>=', Carbon::parse("{$q['from']}T00:00:00-03:00")->utc());
            }
            if (Js::truthy($q['to'] ?? null)) {
                $w->where('createdAt', '<=', Carbon::parse("{$q['to']}T23:59:59.999-03:00")->utc());
            }
            if ($term !== '') {
                $like = '%'.Db::likeEscape($term).'%';
                $w->where(static fn ($o) => $o->whereRaw(Db::textLike('subject'), [$like])->orWhereHas('notes', static fn ($n) => $n->whereRaw(...Db::longTextLike('contentHtml', $term))));
            }
        };
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $rows = Consultation::query()->where($where)
            ->with('matter:id,title,type,deletedAt')
            ->withCount('notes as notesCount')
            ->orderByRaw('"lastNoteAt" DESC NULLS LAST')->orderByDesc('createdAt')->orderByDesc('id')
            ->offset($offset)->limit($q['limit'] + 1)->get();
        $total = Consultation::query()->where($where)->count();
        $grandTotal = Consultation::query()->where($visible)->count();
        $page = Pagination::toPage($rows->all(), $offset, $q['limit'], $total);
        $contacts = $this->contactNames(array_merge(...array_map(static fn ($r) => $r->clientIds ?? [], $page['items'])));
        $users = $this->userNames(array_map(static fn ($r) => $r->responsibleId, $page['items']));
        $matterIds = array_values(array_filter(array_map(static fn ($r) => $r->matterId, $page['items']), Js::truthy(...)));
        $visibleMatters = $matterIds !== [] ? Matter::query()->whereIn('id', $matterIds)->where(ActivityUtils::visibleMatterWhere($member))->pluck('id')->all() : [];
        $visibleSet = array_flip($visibleMatters);
        $tags = TagsService::lookup(array_map(static fn ($r) => $r->tagIds, $page['items']));
        $page['items'] = array_map(static fn (Consultation $r) => [
            'id' => $r->id,
            'subject' => $r->subject,
            'permissions' => ['canEdit' => Permissions::canEditRecord($member, $r), 'canDelete' => Permissions::canDeleteRecord($member, $r)],
            'status' => $r->status,
            'clientIds' => $r->clientIds ?? [],
            'clients' => array_map(static fn ($id) => ['id' => $id, 'name' => $contacts[$id] ?? '—'], $r->clientIds ?? []),
            'matter' => $r->matter && isset($visibleSet[$r->matter->id]) ? ['id' => $r->matter->id, 'title' => $r->matter->title, 'type' => $r->matter->type] : null,
            'responsibleId' => $r->responsibleId,
            'responsibleName' => $users[$r->responsibleId] ?? null,
            'lastNoteAt' => $r->lastNoteAt,
            'waitingOn' => $r->status === 'ACTIVE' ? $r->waitingOn : null,
            'waitingSince' => $r->status === 'ACTIVE' ? $r->waitingSince : null,
            'tags' => TagsService::present($r->tagIds, $tags),
            'notesCount' => (int) $r->notesCount,
            'closedAt' => $r->closedAt,
            'createdAt' => $r->createdAt,
        ], $page['items']);

        return $page + ['grandTotal' => $grandTotal];
    }

    private function load(string $id): Consultation
    {
        $c = Consultation::query()->where('id', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere(Ctx::member()))->first();
        if (! $c) {
            throw Errors::notFound('Atendimento não encontrado.');
        }

        return $c;
    }

    /**
     * O que o formulário edita (ou o registro da linha do tempo). Registro novo, espera, etiqueta e situação mudam o
     * `updatedAt` e não entram aqui: não são motivo para recusar a edição.
     */
    private static function version(Consultation|ConsultationNote $row): string
    {
        return md5((string) json_encode($row instanceof Consultation
            ? [$row->subject, array_values($row->clientIds ?? []), $row->matterId, $row->responsibleId]
            : [$row->contentHtml, $row->occurredAt]));
    }

    /**
     * A linha travada até o fim da transação, se ainda é a que a pessoa abriu.
     *
     * @template T of Consultation|ConsultationNote
     *
     * @param  T  $row
     * @return T
     */
    private static function lockVersion(Consultation|ConsultationNote $row, ?string $ifMatch, string $what): Consultation|ConsultationNote
    {
        // De duas edições ao mesmo tempo, a segunda recebe o aviso.
        $row = $row->newQuery()->whereKey($row->id)->lockForUpdate()->firstOrFail();
        $expected = trim((string) preg_replace('~^W/~', '', (string) $ifMatch), '"');
        if ($expected !== '' && $expected !== self::version($row)) {
            throw Errors::conflict('VERSION_CONFLICT', "Este $what foi alterado por outra pessoa enquanto você editava. Carregue a versão atual e refaça a sua alteração.");
        }

        return $row;
    }

    private function editable(string $id): Consultation
    {
        $c = $this->load($id);
        if (! Permissions::canEditRecord(Ctx::member(), $c)) {
            throw Errors::forbidden();
        }

        return $c;
    }

    public function get(string $id): array
    {
        $c = $this->load($id);
        $notes = ConsultationNote::query()->where('consultationId', $id)->orderByDesc('occurredAt')->orderByDesc('id')->get();
        // Lista NULL no banco é lista vazia, como no Prisma.
        $clientIds = $c->clientIds ?? [];
        $contacts = $this->contactNames($clientIds);
        $users = $this->userNames([$c->responsibleId, $c->createdById, ...$notes->pluck('authorId')->all()]);
        $matter = Js::truthy($c->matterId) ? $this->visibleMatter($c->matterId) : null;
        $member = Ctx::member();
        $row = ['clientIds' => $clientIds] + $c->toArray();
        unset($row['restrictedMatterId'], $row['waitingAlertedAt']);

        return $row + [
            'version' => self::version($c),
            'tags' => TagsService::present($c->tagIds, TagsService::lookup([$c->tagIds])),
            'clients' => array_map(static fn ($cid) => ['id' => $cid, 'name' => $contacts[$cid] ?? '—'], $clientIds),
            'matter' => $matter?->toArray(),
            'responsibleName' => $users[$c->responsibleId] ?? null,
            'createdByName' => $users[$c->createdById] ?? null,
            'notes' => $notes->map(static function (ConsultationNote $n) use ($member, $users) {
                $canEdit = $n->authorId === $member->userId || $member->profile === 'COORDINATOR';

                return $n->toArray() + ['version' => self::version($n), 'authorName' => $users[$n->authorId] ?? null, 'permissions' => ['canEdit' => $canEdit, 'canDelete' => $canEdit]];
            })->all(),
            'permissions' => ['canEdit' => Permissions::canEditRecord($member, $c), 'canDelete' => Permissions::canDeleteRecord($member, $c)],
        ];
    }

    /**
     * Na edição (`$current`), confere só o que muda: o cliente na lixeira ou o responsável que saiu do escritório, já
     * gravados no atendimento, não impedem corrigir o resto.
     *
     * @return list<string>
     */
    private function validate(array $b, ?Consultation $current = null): array
    {
        $ids = array_values(array_unique($b['clientIds']));
        $new = array_values(array_diff($ids, $current->clientIds ?? []));
        if (Contact::query()->whereIn('id', $new)->whereNull('deletedAt')->count() !== count($new)) {
            throw Errors::field('clientIds', 'Cliente não encontrado');
        }
        if (Js::truthy($b['matterId'] ?? null) && $b['matterId'] !== $current?->matterId && ! $this->visibleMatter($b['matterId'])) {
            throw Errors::field('matterId', 'Processo não encontrado');
        }
        if (Js::truthy($b['responsibleId'] ?? null) && $b['responsibleId'] !== $current?->responsibleId) {
            $membership = Membership::admin()->where('tenantId', Ctx::tenantId())->where('userId', $b['responsibleId'])->first();
            if (! $membership || $membership->status !== 'ACTIVE' || $membership->isCustomerPortal) {
                throw Errors::field('responsibleId', 'Responsável inválido');
            }
        }

        return $ids;
    }

    public function create(array $b): array
    {
        $html = Sanitize::cleanHtml($b['noteHtml']);
        if (Sanitize::plainText($html) === '') {
            throw Errors::field('noteHtml', 'Obrigatório');
        }
        $clientIds = $this->validate($b);
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        $now = Carbon::now();
        $id = Db::tx(static function () use ($b, $html, $clientIds, $tenantId, $userId, $now) {
            $c = Consultation::query()->create(['tenantId' => $tenantId, 'subject' => $b['subject'], 'clientIds' => $clientIds, 'matterId' => $b['matterId'], 'responsibleId' => $b['responsibleId'] ?? $userId, 'createdById' => $userId, 'lastNoteAt' => $now]);
            ConsultationNote::query()->create(['tenantId' => $tenantId, 'consultationId' => $c->id, 'contentHtml' => $html, 'authorId' => $userId, 'occurredAt' => $now]);
            Contact::query()->whereIn('id', $clientIds)->where('isClient', false)->update(['isClient' => true]);

            return $c->id;
        });
        $this->audit->log(['action' => 'consultation.create', 'entity' => 'Consultation', 'entityId' => $id, 'after' => ['subject' => $b['subject']]]);

        return $this->get($id);
    }

    public function update(string $id, array $b, ?string $ifMatch = null): array
    {
        $previous = Db::tx(function () use ($id, $b, $ifMatch) {
            $before = self::lockVersion($this->editable($id), $ifMatch, 'atendimento');
            $clientIds = $this->validate($b, $before);
            $previous = FieldHistory::snapshot('Consultation', $before);
            $before->update(['subject' => $b['subject'], 'clientIds' => $clientIds, 'matterId' => $b['matterId'], 'responsibleId' => $b['responsibleId'] ?? $before->responsibleId]);

            return $previous;
        });
        $this->auditChanges($id, $previous);

        return $this->get($id);
    }

    public function remove(string $id): void
    {
        $c = $this->load($id);
        if (! Permissions::canDeleteRecord(Ctx::member(), $c)) {
            throw Errors::forbidden();
        }
        $this->updateRow($id, ['deletedAt' => Carbon::now()]);
        $this->audit->log(['action' => 'consultation.delete', 'entity' => 'Consultation', 'entityId' => $id, 'before' => ['subject' => $c->subject]]);
    }

    public function setStatus(string $id, string $status): array
    {
        $previous = FieldHistory::snapshot('Consultation', $this->editable($id));
        // Encerrar ou reabrir zera a espera: a vez é marcada de novo no atendimento ativo.
        $this->updateRow($id, ['status' => $status, 'closedAt' => $status === 'CLOSED' ? Carbon::now() : null, 'waitingOn' => null, 'waitingSince' => null, 'waitingAlertedAt' => null]);
        $this->auditChanges($id, $previous);

        return $this->get($id);
    }

    /**
     * De quem é a vez no atendimento ativo: "Aguardando o cliente", "Aguardando o escritório" ou nenhum (null). A
     * contagem dos dias de espera recomeça a cada troca; repetir a mesma situação não a reinicia.
     */
    public function setWaiting(string $id, ?string $waitingOn): array
    {
        $c = $this->load($id);
        if ($c->status !== 'ACTIVE') {
            throw Errors::rule('CONSULTATION_CLOSED', 'Reabra o atendimento para marcar de quem é a vez.');
        }
        if ($c->waitingOn !== $waitingOn) {
            $this->updateRow($id, ['waitingOn' => $waitingOn, 'waitingSince' => $waitingOn ? Carbon::now() : null, 'waitingAlertedAt' => null]);
            $this->audit->log(['action' => 'consultation.waiting', 'entity' => 'Consultation', 'entityId' => $id, 'before' => ['waitingOn' => $c->waitingOn], 'after' => ['waitingOn' => $waitingOn]]);
        }

        return $this->get($id);
    }

    private function touch(string $id): void
    {
        $last = ConsultationNote::query()->where('consultationId', $id)->max('occurredAt');
        $this->updateRow($id, ['lastNoteAt' => $last]);
    }

    public function addNote(string $id, array $b): array
    {
        $this->load($id);
        $html = Sanitize::cleanHtml($b['contentHtml']);
        if (Sanitize::plainText($html) === '') {
            throw Errors::field('contentHtml', 'Obrigatório');
        }
        ConsultationNote::query()->create(['tenantId' => Ctx::tenantId(), 'consultationId' => $id, 'contentHtml' => $html, 'authorId' => Ctx::userId(), 'occurredAt' => Js::truthy($b['occurredAt'] ?? null) ? Carbon::parse($b['occurredAt'])->utc() : Carbon::now()]);
        $this->touch($id);

        return $this->get($id);
    }

    private function note(string $id, string $noteId): ConsultationNote
    {
        $this->load($id);
        $n = ConsultationNote::query()->where('id', $noteId)->where('consultationId', $id)->first();
        if (! $n) {
            throw Errors::notFound('Registro não encontrado.');
        }
        $m = Ctx::member();
        if ($n->authorId !== $m->userId && $m->profile !== 'COORDINATOR') {
            throw Errors::forbidden();
        }

        return $n;
    }

    public function updateNote(string $id, string $noteId, array $b, ?string $ifMatch = null): array
    {
        $n = $this->note($id, $noteId);
        $html = Sanitize::cleanHtml($b['contentHtml']);
        if (Sanitize::plainText($html) === '') {
            throw Errors::field('contentHtml', 'Obrigatório');
        }
        Db::tx(static function () use ($n, $b, $html, $ifMatch) {
            $n = self::lockVersion($n, $ifMatch, 'registro');
            $n->update(['contentHtml' => $html, 'occurredAt' => Js::truthy($b['occurredAt'] ?? null) ? Carbon::parse($b['occurredAt'])->utc() : $n->occurredAt]);
        });
        $this->touch($id);

        return $this->get($id);
    }

    public function removeNote(string $id, string $noteId): array
    {
        $n = $this->note($id, $noteId);
        if (ConsultationNote::query()->where('consultationId', $id)->count() <= 1) {
            throw Errors::rule('CONSULTATION_NEEDS_NOTE', 'O atendimento precisa ter ao menos um registro.');
        }
        $n->delete();
        $this->touch($id);

        return $this->get($id);
    }

    /** "Transformar em processo/caso": devolve o pré-preenchimento do formulário de processo (que vincula o atendimento ao salvar). */
    public function convert(string $id, string $type): array
    {
        $c = $this->get($id);
        $notes = $c['notes'];
        usort($notes, static fn ($a, $b) => strcmp($a['occurredAt'], $b['occurredAt']));
        $first = $notes[0] ?? null;

        return [
            'type' => $type,
            'title' => $c['subject'],
            'fromConsultationId' => $c['id'],
            'responsibleId' => $c['responsibleId'],
            'clients' => $c['clients'],
            'notes' => $first ? mb_substr(Reports::htmlToText($first['contentHtml']), 0, 2000) : null,
        ];
    }

    /** @return array{buf: string, name: string} */
    public function report(string $id): array
    {
        $c = $this->get($id);
        $office = Tenant::admin()->where('id', Ctx::tenantId())->value('name');
        $buf = Reports::buildPdf([
            'title' => $c['subject'],
            'subtitle' => 'Atendimento',
            'office' => $office,
            'blocks' => [
                [
                    'kind' => 'fields',
                    'items' => [
                        ['Clientes', implode(', ', array_column($c['clients'], 'name'))],
                        ['Status', Schemas::CONSULTATION_STATUS_LABEL[$c['status']] ?? $c['status']],
                        ['Processo/caso', $c['matter']['title'] ?? null],
                        ['Responsável', $c['responsibleName']],
                        ['Criado em', Reports::fmtDate($c['createdAt'])],
                        ['Encerrado em', $c['closedAt'] ? Reports::fmtDate($c['closedAt']) : null],
                    ],
                ],
                ['kind' => 'heading', 'text' => 'Registros'],
                ['kind' => 'table', 'columns' => [['header' => 'Data', 'width' => 2], ['header' => 'Autor', 'width' => 2], ['header' => 'Registro', 'width' => 7]], 'rows' => array_map(static fn ($n) => [Reports::fmtDateTime($n['occurredAt']), $n['authorName'] ?? '', Reports::htmlToText($n['contentHtml'])], array_reverse($c['notes']))],
            ],
        ]);

        return ['buf' => $buf, 'name' => 'atendimento-'.preg_replace('/[^\p{L}\p{N}]+/u', '-', mb_substr($c['subject'], 0, 40)).'.pdf'];
    }
}
