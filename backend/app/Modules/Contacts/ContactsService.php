<?php

namespace App\Modules\Contacts;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Services\FieldHistory;
use App\Core\Shared\Money;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\MatterAccess;
use App\Core\Support\Pagination;
use App\Core\Support\Reports;
use App\Core\Support\RequestIntent;
use App\Core\Support\SheetReader;
use App\Models\AuditLog;
use App\Models\Bill;
use App\Models\CaptainContactInsight;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\ContactMessage;
use App\Models\ContactNotification;
use App\Models\DebtCalculation;
use App\Models\Document;
use App\Models\Expense;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\OdsignEnvelope;
use App\Models\ProviderCharge;
use App\Models\ProviderCustomerLink;
use App\Models\RgpsCalculation;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Billing\BillingService;
use App\Modules\Matters\MatterHistory;
use App\Modules\Tags\Schemas as TagSchemas;
use App\Modules\Tags\TagsService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use stdClass;
use Throwable;

/** Contatos: lista com filtros, CRUD PF/PJ, exclusão protegida, mesclagem, resumo das abas, notificações, importação e exportação. */
class ContactsService
{
    public function __construct(private AuditService $audit, private ContactDuplicates $duplicates, private MatterHistory $matters) {}

    private static function dateOrNull(?string $value): ?Carbon
    {
        return $value ? Carbon::parse("{$value}T00:00:00.000Z")->utc() : null;
    }

    /** Filtros aplicados no banco, antes da contagem e da paginação. @return array{0: string, 1: list<mixed>} */
    private function where(array $q): array
    {
        $term = isset($q['q']) || isset($q['search']) ? Js::trim((string) ($q['q'] ?? $q['search'])) : '';
        $tenantId = Ctx::tenantId();
        $conds = ['"tenantId" = ?', '"deletedAt" IS NULL'];
        $bindings = [$tenantId];
        if ($term !== '') {
            $like = '%'.Db::likeEscape($term).'%';
            $digits = Validators::documentTerm($term);
            $sql = "(f_unaccent(lower(name)) LIKE f_unaccent(lower(?)) OR f_unaccent(lower(coalesce(nickname, ''))) LIKE f_unaccent(lower(?))";
            array_push($bindings, $like, $like);
            if (strlen($digits) >= 5) {
                $sql .= " OR documents->>'cpf' LIKE ? OR documents->>'cnpj' LIKE ?";
                array_push($bindings, "%$digits%", "%$digits%");
            }
            $conds[] = $sql.')';
        }
        if (! empty($q['letter'])) {
            $conds[] = 'upper(left(f_unaccent(trim(name)), 1)) = ?';
            $bindings[] = $q['letter'];
        }
        if ($q['ids'] !== []) {
            $conds[] = 'id = ANY(?::text[])';
            $bindings[] = Db::arrayParam($q['ids']);
        }
        if (($q['tagIds'] ?? []) !== []) {
            $conds[] = '"tagIds" && ?::text[]';
            $bindings[] = Db::arrayParam($q['tagIds']);
        }
        if (($q['mine'] ?? false) === true) {
            $conds[] = '"createdById" = ?';
            $bindings[] = Ctx::userId();
        }
        if (array_key_exists('isClient', $q)) {
            $conds[] = '"isClient" = ?';
            $bindings[] = $q['isClient'] ? 'true' : 'false';
        }
        $notification = 'SELECT 1 FROM "ContactNotification" n WHERE n."tenantId" = ? AND n."contactId" = "Contact".id AND n."isActive" = true';
        if (($q['notifications'] ?? null) === 'WITHOUT') {
            $conds[] = "NOT EXISTS ($notification)";
            $bindings[] = $tenantId;
        } elseif (($q['notifications'] ?? null) === 'WITH' || ! empty($q['notificationType'])) {
            $typed = ! empty($q['notificationType']);
            $conds[] = "EXISTS ($notification".($typed ? ' AND n.type::text = ?' : '').')';
            $bindings[] = $tenantId;
            if ($typed) {
                $bindings[] = $q['notificationType'];
            }
        }

        return [implode(' AND ', $conds), $bindings];
    }

    public function list(array $q): array
    {
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        [$where, $bindings] = $this->where($q);
        ['rows' => $rows, 'total' => $total, 'all' => $all] = Db::tx(function () use ($where, $bindings, $q, $offset) {
            $ids = array_column(Db::app()->select("SELECT id FROM \"Contact\" WHERE $where ORDER BY name ASC, id ASC LIMIT ? OFFSET ?", [...$bindings, $q['limit'] + 1, $offset]), 'id');
            $rows = Contact::query()->whereIn('id', $ids)->orderBy('name')->orderBy('id')
                ->select(['createdById', 'id', 'kind', 'isClient', 'name', 'nickname', 'phones', 'emails', 'documents', 'tagIds', 'createdAt'])
                ->withCount(['notifications as notificationsCount' => static fn ($n) => $n->where('isActive', true)])
                ->get();
            $total = (int) Db::app()->selectOne("SELECT count(*) AS total FROM \"Contact\" WHERE $where", $bindings)->total;
            $all = Contact::query()->whereNull('deletedAt')->count();

            return ['rows' => $rows, 'total' => $total, 'all' => $all];
        });
        $member = Ctx::member();
        $tags = TagsService::lookup($rows->pluck('tagIds'));
        $items = $rows->map(static function (Contact $contact) use ($member, $tags) {
            $row = $contact->toArray();
            $owner = ['createdById' => $contact->createdById];
            unset($row['createdById']);

            return $row + ['tags' => TagsService::present($contact->tagIds, $tags), 'canEdit' => Permissions::canEditRecord($member, $owner), 'canDelete' => Permissions::canDeleteRecord($member, $owner)];
        })->all();

        return Pagination::toPage($items, $offset, $q['limit'], $total) + ['totalAll' => $all];
    }

    private function findOr404(string $id): Contact
    {
        $contact = Contact::query()->where('id', $id)->whereNull('deletedAt')->first();
        if (! $contact) {
            throw Errors::notFound('Contato não encontrado.');
        }

        return $contact;
    }

    public function get(string $id): array
    {
        $contact = $this->findOr404($id);
        $creator = User::admin()->where('id', $contact->createdById)->value('name');
        $member = Ctx::member();

        return $contact->toArray() + [
            'tags' => TagsService::present($contact->tagIds, TagsService::lookup([$contact->tagIds])),
            'createdByName' => $creator,
            'canEdit' => Permissions::canEditRecord($member, $contact),
            'canDelete' => Permissions::canDeleteRecord($member, $contact),
        ];
    }

    private function data(array $input): array
    {
        $bank = $input['bankAccount'] ?? null;
        $hasBank = is_array($bank) && array_filter($bank, Js::truthy(...)) !== [];

        return [
            'kind' => $input['kind'],
            'isClient' => $input['isClient'],
            'name' => $input['name'],
            'nickname' => $input['nickname'],
            'code' => $input['code'],
            'origin' => $input['origin'],
            'treatment' => $input['treatment'],
            'birthDate' => self::dateOrNull($input['birthDate'] ?? null),
            'deathDate' => self::dateOrNull($input['deathDate'] ?? null),
            'isDeceased' => $input['isDeceased'],
            'gender' => $input['gender'],
            'maritalStatus' => $input['maritalStatus'],
            'profession' => $input['profession'],
            'company' => $input['company'],
            'economicActivity' => $input['economicActivity'],
            'fatherName' => $input['fatherName'],
            'motherName' => $input['motherName'],
            'birthplaceCity' => $input['birthplaceCity'],
            'birthplaceCountry' => $input['birthplaceCountry'],
            'nationality' => $input['nationality'],
            'contactPerson' => $input['contactPerson'],
            'contactRole' => $input['contactRole'],
            'simplesNacional' => $input['simplesNacional'],
            'comments' => $input['comments'],
            'phones' => $input['phones'],
            'emails' => $input['emails'],
            'websites' => $input['websites'],
            'addresses' => $input['addresses'],
            'documents' => Js::obj($input['documents'] ?? []),
            'bankAccount' => $hasBank ? $bank : null,
        ];
    }

    public function create(array $input, ?string $key = null): array
    {
        $receipt = Db::tx(fn () => RequestIntent::accept($key, 'contact.create', $input, function () use ($input) {
            $contact = Contact::query()->create(['tenantId' => Ctx::tenantId(), 'createdById' => Ctx::userId()] + $this->data($input));
            $this->audit->log(['action' => 'contact.create', 'entity' => 'Contact', 'entityId' => $contact->id, 'after' => ['name' => $contact->name, 'kind' => $contact->kind, 'isClient' => $contact->isClient]], 'pgsql');

            return [$contact->id];
        }));

        return $this->get($receipt['ids'][0]);
    }

    public function update(string $id, array $input, ?string $ifMatch = null): Contact
    {
        [$before, $previous] = Db::tx(function () use ($id, $input, $ifMatch) {
            // Travada entre conferir a versão e gravar: de duas edições ao mesmo tempo, a segunda recebe o aviso.
            $before = Contact::query()->where('id', $id)->whereNull('deletedAt')->lockForUpdate()->first() ?? throw Errors::notFound('Contato não encontrado.');
            if (! Permissions::canEditRecord(Ctx::member(), ['createdById' => $before->createdById])) {
                throw Errors::forbidden('Você não tem permissão para editar este contato.');
            }
            if ($ifMatch !== null && $ifMatch !== '' && $ifMatch !== $before->updatedAt->copy()->utc()->format('Y-m-d\TH:i:s.v\Z')) {
                throw Errors::conflict('VERSION_CONFLICT', 'Este contato foi alterado por outra pessoa enquanto você editava. Carregue a versão atual e refaça as suas alterações.');
            }
            $previous = FieldHistory::snapshot('Contact', $before);
            $before->update($this->data($input));

            return [$before, $previous];
        });
        // Antes e depois de cada campo alterado, para o histórico da ficha.
        [$old, $new] = FieldHistory::changes('Contact', $previous, FieldHistory::snapshot('Contact', $before->refresh()));
        if ($new !== []) {
            $this->audit->log(['action' => 'contact.update', 'entity' => 'Contact', 'entityId' => $id, 'before' => $old, 'after' => $new]);
        }

        return $before;
    }

    public function batch(array $input): array
    {
        $updated = [];
        $failed = [];
        foreach (array_unique($input['ids']) as $id) {
            try {
                if ($input['action'] === 'DELETE') {
                    $this->remove($id);
                } else {
                    $before = $this->findOr404($id);
                    if (! Permissions::canEditRecord(Ctx::member(), ['createdById' => $before->createdById])) {
                        throw Errors::forbidden();
                    }
                    $previous = $before->isClient;
                    $isClient = $input['action'] === 'SET_CLIENT';
                    $before->update(['isClient' => $isClient]);
                    $this->audit->log(['action' => 'contact.update', 'entity' => 'Contact', 'entityId' => $id, 'before' => ['isClient' => $previous], 'after' => ['isClient' => $isClient]]);
                }
                $updated[] = $id;
            } catch (Throwable $error) {
                $failed[] = ['id' => $id, 'message' => $error->getMessage()];
            }
        }

        return ['updated' => $updated, 'failed' => $failed];
    }

    /** @param list<string> $contactIds */
    private function activeMatterCount(array $contactIds): int
    {
        return Matter::query()->whereNull('deletedAt')->where('status', 'ACTIVE')
            ->whereHas('parties', static fn ($q) => $q->whereIn('contactId', $contactIds))->count();
    }

    public function remove(string $id): void
    {
        $contact = $this->findOr404($id);
        if (! Permissions::canDeleteRecord(Ctx::member(), ['createdById' => $contact->createdById])) {
            throw Errors::forbidden('Você não tem permissão para excluir este contato.');
        }
        if ($this->activeMatterCount([$id]) > 0) {
            // Processo oculto também bloqueia, mas a mensagem só conta o que o usuário vê.
            $n = Matter::query()->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->where('status', 'ACTIVE')
                ->whereHas('parties', static fn ($q) => $q->where('contactId', $id))->count();
            throw Errors::conflict('CONTACT_HAS_MATTERS', $n
                ? "Este contato está vinculado a $n ".($n === 1 ? 'processo ativo' : 'processos ativos').'. Encerre ou altere os processos antes de excluí-lo.'
                : 'Este contato está vinculado a processo ativo e não pode ser excluído. Fale com o coordenador do escritório.', ['matters' => $n]);
        }
        $contact->update(['deletedAt' => Carbon::now()]);
        Membership::query()->where('contactId', $id)->where('isCustomerPortal', true)->update(['status' => 'INACTIVE', 'inviteTokenHash' => null, 'inviteExpiresAt' => null]);
        $this->audit->log(['action' => 'contact.delete', 'entity' => 'Contact', 'entityId' => $id, 'before' => ['name' => $contact->name, 'kind' => $contact->kind]]);
    }

    // ---------------- Mesclagem ----------------

    private const MERGE_SCALARS = ['name', 'nickname', 'kind', 'isClient', 'code', 'origin', 'treatment', 'birthDate', 'deathDate', 'isDeceased', 'gender', 'maritalStatus', 'profession', 'company', 'economicActivity', 'fatherName', 'motherName', 'birthplaceCity', 'birthplaceCountry', 'nationality', 'contactPerson', 'contactRole', 'simplesNacional', 'comments', 'bankAccount'];

    /** @param list<array<string, mixed>> $items */
    private static function uniq(array $items, callable $key): array
    {
        $seen = [];
        $out = [];
        foreach ($items as $item) {
            $k = $key($item);
            if ($k === '' || isset($seen[$k])) {
                continue;
            }
            $seen[$k] = true;
            $out[] = $item;
        }

        return $out;
    }

    /** `false` também cede: a marca de cliente, falecido ou Simples de um dos mesclados vale para o mantido. */
    private static function emptyValue(mixed $value): bool
    {
        return $value === null || $value === '' || $value === false || ($value instanceof stdClass && get_object_vars($value) === []);
    }

    /**
     * Documentos somados campo a campo: cada campo fica com o primeiro valor preenchido na ordem dada.
     *
     * @param  iterable<Contact>  $contacts
     * @return array<string, mixed>
     */
    private static function mergeDocuments(iterable $contacts): array
    {
        $out = [];
        foreach ($contacts as $contact) {
            foreach (json_decode((string) json_encode($contact->documents), true) ?: [] as $key => $value) {
                $filled = is_array($value) ? array_filter($value, static fn ($v) => $v !== null && $v !== '') !== [] : ! self::emptyValue($value);
                if ($filled && ! isset($out[$key])) {
                    $out[$key] = $value;
                }
            }
        }

        return $out;
    }

    public function merge(array $input): array
    {
        // As partes mudam de contato, e o título com elas: entra no histórico de cada processo.
        $matterIds = MatterParty::query()->whereIn('contactId', $input['mergeIds'])->distinct()->pluck('matterId')->all();

        return $this->matters->recordMany($matterIds, fn () => $this->mergeContacts($input));
    }

    private function mergeContacts(array $input): array
    {
        $mergeIds = array_values(array_unique(array_filter($input['mergeIds'], static fn ($x) => $x !== $input['keepId'])));
        if ($mergeIds === []) {
            throw Errors::field('mergeIds', 'Selecione ao menos 2 contatos.');
        }
        $keepId = $input['keepId'];
        $choices = $input['fieldChoices'] instanceof stdClass ? [] : $input['fieldChoices'];
        [$names, $moved] = Db::tx(function () use ($keepId, $mergeIds, $choices) {
            // As fichas ficam travadas até o fim: outra mescla ou edição ao mesmo tempo não se perde nem duplica vínculo.
            $byId = Contact::query()->whereIn('id', [$keepId, ...$mergeIds])->whereNull('deletedAt')->orderBy('id')->lockForUpdate()->get()->keyBy('id');
            if ($byId->count() !== count($mergeIds) + 1) {
                throw Errors::notFound('Contato não encontrado.');
            }
            $member = Ctx::member();
            if (! $byId->every(static fn ($c) => Permissions::canEditRecord($member, ['createdById' => $c->createdById]))) {
                throw Errors::forbidden('Você não tem permissão para mesclar estes contatos.');
            }
            // O mantido primeiro; os demais na ordem em que foram escolhidos.
            $all = collect([$keepId, ...$mergeIds])->map(static fn ($id) => $byId[$id]);
            $names = $all->pluck('name')->all();
            $data = self::mergedData($all, $choices);
            $moved = self::moveLinks($keepId, $mergeIds);
            $byId[$keepId]->update($data);
            Contact::query()->whereIn('id', $mergeIds)->update(['deletedAt' => Carbon::now()]);

            return [$names, $moved];
        });
        $this->audit->log(['action' => 'contact.merge', 'entity' => 'Contact', 'entityId' => $keepId, 'before' => ['mergeIds' => $mergeIds, 'names' => $names], 'after' => ['fieldChoices' => $choices === [] ? new stdClass : $choices, 'moved' => $moved]]);

        return ['contact' => $this->get($keepId), 'moved' => $moved];
    }

    /**
     * Campos do contato mantido depois da mescla.
     *
     * @param  Collection<int, Contact>  $all  o mantido primeiro
     * @param  array<string, string>  $choices  campo => contato escolhido
     * @return array<string, mixed>
     */
    private static function mergedData(Collection $all, array $choices): array
    {
        $byId = $all->keyBy('id');
        $keep = $all->firstOrFail();
        // Campos escalares: valor do contato escolhido (padrão: mantido; se vazio, primeiro preenchido).
        $data = [];
        foreach (self::MERGE_SCALARS as $field) {
            $chosen = $choices[$field] ?? null;
            if ($chosen && isset($byId[$chosen])) {
                $data[$field] = $byId[$chosen]->{$field};
            } elseif (self::emptyValue($keep->{$field})) {
                $other = $all->first(static fn ($c) => ! self::emptyValue($c->{$field}));
                if ($other) {
                    $data[$field] = $other->{$field};
                }
            }
        }
        // CPF e CNPJ valem como um campo só, o que a tela mostra: os do escolhido, mesmo vazios; sem escolha, os do primeiro
        // que tem um dos dois. RG, CNH e os demais documentos se somam.
        $chosen = $byId[$choices['documents'] ?? ''] ?? null;
        $taxIds = static fn (Contact $c) => array_intersect_key(self::mergeDocuments([$c]), ['cpf' => true, 'cnpj' => true]);
        $documents = array_diff_key(self::mergeDocuments($chosen ? [$chosen, ...$all] : $all), ['cpf' => true, 'cnpj' => true]);
        $data['documents'] = Js::obj($documents + ($chosen ? $taxIds($chosen) : ($all->map($taxIds)->first(static fn (array $ids) => $ids !== []) ?? [])));
        $collect = static fn (string $field) => $all->flatMap(static fn ($c) => $c->{$field} ?? [])->values()->all();
        $data['phones'] = self::uniq($collect('phones'), static fn ($p) => Validators::onlyDigits($p['number'] ?? ''));
        $data['emails'] = self::uniq($collect('emails'), static fn ($e) => mb_strtolower((string) ($e['address'] ?? '')));
        $data['websites'] = self::uniq($collect('websites'), static fn ($w) => mb_strtolower((string) ($w['url'] ?? '')));
        // Etiquetas: as de todos os contatos mesclados, até o limite por registro.
        $data['tagIds'] = array_slice(array_values(array_unique($collect('tagIds'))), 0, TagSchemas::MAX_PER_RECORD);
        $data['addresses'] = self::uniq($collect('addresses'), static fn ($a) => mb_strtolower(Validators::onlyDigits($a['zipCode'] ?? '').'|'.($a['number'] ?? '').'|'.($a['street'] ?? '')));

        // Descadastro de qualquer um dos mesclados vale para o contato mantido: o cliente pediu para não receber.
        $optOut = $all->pluck('messagesOptOutAt')->filter()->min();
        if ($optOut !== null) {
            $data['messagesOptOutAt'] = $optOut;
        }

        return $data;
    }

    /**
     * Passa para o contato mantido tudo o que aponta para os mesclados. Vínculo novo com contato entra aqui e na lixeira
     * (`TrashService::contactKeptBy`); o `VinculosDosCadastrosTest` cobra pelo schema.
     *
     * @param  list<string>  $mergeIds
     * @return array<string, int>
     */
    private static function moveLinks(string $keepId, array $mergeIds): array
    {
        $tenantId = Ctx::tenantId();
        // A fusão muda todos os vínculos do contato. Não transfira nem amplie
        // silenciosamente a identidade de um cliente com acesso ao portal.
        $portal = Membership::query()->whereIn('contactId', [$keepId, ...$mergeIds])->where('isCustomerPortal', true)->whereIn('status', ['ACTIVE', 'INVITED'])->exists();
        if ($portal) {
            throw Errors::conflict('CONTACT_PORTAL_ACCESS', 'Desative os acessos e convites do portal destes contatos antes de mesclar. Revise e conceda o acesso novamente após a mesclagem.');
        }
        $r = [];
        $r['matterParties'] = self::moveParties($keepId, $mergeIds);
        $r['honoraries'] = Honorary::query()->whereIn('clientId', $mergeIds)->update(['clientId' => $keepId]);
        $r['expenses'] = Expense::query()->whereIn('clientId', $mergeIds)->update(['clientId' => $keepId]);
        $r['bills'] = Bill::query()->whereIn('clientId', $mergeIds)->update(['clientId' => $keepId]);
        $r['financialEntries'] = FinancialEntry::query()->whereIn('counterpartId', $mergeIds)->update(['counterpartId' => $keepId]);
        $r['documents'] = Document::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId]);
        $r['notifications'] = self::moveNotifications($keepId, $mergeIds);
        $r['messages'] = ContactMessage::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId]);
        $r['comments'] = Comment::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId]);
        FinancialAccount::query()->whereIn('managerContactId', $mergeIds)->update(['managerContactId' => $keepId]);
        Membership::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId]);
        // Cobranças espelhadas, cálculos, envelopes e clientes do provedor também seguem o contato mantido. Por conta de
        // cobrança fica um único cliente do provedor: o do contato mantido, senão o mais antigo dos mesclados.
        $r['providerCharges'] = ProviderCharge::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId]);
        $r['calculations'] = DebtCalculation::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId])
            + RgpsCalculation::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId]);
        $r['envelopes'] = OdsignEnvelope::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId]);
        $merge = Db::arrayParam($mergeIds);
        Db::app()->delete('DELETE FROM "ProviderCustomerLink" l WHERE l."tenantId" = ? AND l."contactId" = ANY(?::text[])
            AND EXISTS (SELECT 1 FROM "ProviderCustomerLink" o WHERE o."tenantId" = l."tenantId" AND o."accountId" = l."accountId" AND o.provider = l.provider
              AND (o."contactId" = ? OR (o."contactId" = ANY(?::text[]) AND (o."createdAt", o.id) < (l."createdAt", l.id))))', [$tenantId, $merge, $keepId, $merge]);
        ProviderCustomerLink::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId]);
        // Resumo do Assistente: um por pessoa. Fica o do contato mantido, senão o mais recente dos mesclados.
        Db::app()->delete('DELETE FROM "CaptainContactInsight" i WHERE i."tenantId" = ? AND i."contactId" = ANY(?::text[])
            AND EXISTS (SELECT 1 FROM "CaptainContactInsight" o WHERE o."tenantId" = i."tenantId" AND o."userId" = i."userId"
              AND (o."contactId" = ? OR (o."contactId" = ANY(?::text[]) AND (o."updatedAt", o.id) > (i."updatedAt", i.id))))', [$tenantId, $merge, $keepId, $merge]);
        CaptainContactInsight::query()->whereIn('contactId', $mergeIds)->update(['contactId' => $keepId]);
        $r['consultations'] = Db::app()->update('UPDATE "Consultation" SET "clientIds" = ARRAY(
              SELECT DISTINCT x FROM unnest(array_append(array(SELECT unnest("clientIds") EXCEPT SELECT unnest(?::text[])), ?::text)) AS x
            )
            WHERE "tenantId" = ? AND "clientIds" && ?::text[]', [$merge, $keepId, $tenantId, $merge]);

        return $r;
    }

    /**
     * Partes de processo. Quando mais de um dos contatos está no mesmo processo, fica uma parte só, com a qualificação,
     * o polo e a marca de cliente de todas; com qualificações ou polos diferentes, as duas ficam, no contato mantido.
     *
     * @param  list<string>  $mergeIds
     */
    private static function moveParties(string $keepId, array $mergeIds): int
    {
        $matterIds = MatterParty::query()->whereIn('contactId', $mergeIds)->distinct()->pluck('matterId')->all();
        $byMatter = MatterParty::query()->whereIn('matterId', $matterIds)->whereIn('contactId', [$keepId, ...$mergeIds])
            ->orderByRaw('"contactId" = ? DESC', [$keepId])->orderBy('id')->lockForUpdate()->get()->groupBy('matterId');
        $moved = 0;
        $agree = static fn (?string $a, ?string $b) => $a === null || $b === null || $a === $b;
        foreach ($byMatter as $parties) {
            /** @var list<MatterParty> $kept */
            $kept = [];
            foreach ($parties as $party) {
                $moved += $party->contactId === $keepId ? 0 : 1;
                $same = null;
                foreach ($kept as $k) {
                    if ($agree($k->roleId, $party->roleId) && $agree($k->pole, $party->pole)) {
                        $same = $k;
                        break;
                    }
                }
                if ($same === null || $party->contactId === $keepId) {
                    $party->contactId = $keepId;
                    $kept[] = $party;

                    continue;
                }
                $same->roleId ??= $party->roleId;
                $same->pole ??= $party->pole;
                $same->isClient = $same->isClient || $party->isClient;
                $same->isMainClient = $same->isMainClient || $party->isMainClient;
                $party->delete();
            }
            foreach ($kept as $party) {
                $party->save();
            }
        }

        return $moved;
    }

    /**
     * Avisos ao cliente: o mesmo tipo para o mesmo e-mail vira um só, para o cliente não receber em dobro. O descadastro
     * de qualquer um deles vale, inclusive pelo link dos e-mails já enviados (`mergedIds`), e a janela continua do último envio.
     *
     * @param  list<string>  $mergeIds
     */
    private static function moveNotifications(string $keepId, array $mergeIds): int
    {
        $rows = ContactNotification::query()->whereIn('contactId', [$keepId, ...$mergeIds])
            ->orderByRaw('"contactId" = ? DESC', [$keepId])->orderBy('createdAt')->orderBy('id')->lockForUpdate()->get();
        $moved = $rows->whereIn('contactId', $mergeIds)->count();
        foreach ($rows->groupBy(static fn (ContactNotification $n) => $n->type.'|'.mb_strtolower($n->email)) as $same) {
            $first = $same->firstOrFail();
            $gone = $same->skip(1)->pluck('id');
            ContactNotification::query()->whereIn('id', $gone->all())->delete();
            $first->update(['contactId' => $keepId, 'mergedIds' => $same->flatMap(static fn ($n) => $n->mergedIds)->concat($gone)->all(), 'isActive' => $same->every('isActive', true), 'lastSentAt' => $same->pluck('lastSentAt')->filter()->max(),
                'sentHearings' => $same->contains(static fn ($n) => $n->sentHearings !== null) ? Js::obj($same->reverse()->reduce(static fn (array $all, $n) => array_merge($all, (array) $n->sentHearings), [])) : null]);
        }

        return $moved;
    }

    // ---------------- Resumo das abas e listas relacionadas ----------------

    private static function money(float $value): string
    {
        return number_format($value, 2, '.', '');
    }

    public function summary(string $id): array
    {
        $this->findOr404($id);
        $m = Ctx::member();
        $seeMoney = Permissions::can($m, 'honoraries.access') && FeatureAccess::enabled('billing', Ctx::tenantId());
        $billing = ActivityUtils::visibleBillingWhere($m);
        $hasClient = static fn ($q) => $q->where('clientId', $id)->whereNull('deletedAt')->where($billing);
        $documents = Document::query()->where('contactId', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere($m))->count();
        $consultations = Consultation::query()->whereRaw('? = ANY("clientIds")', [$id])->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($m))->count();
        $matterRows = Matter::query()->whereNull('deletedAt')->whereHas('parties', static fn ($q) => $q->where('contactId', $id))->get(['id', 'status', 'visibility', 'createdById', 'responsibleId', 'responsibleTeamId', 'teamId']);
        $notifications = ContactNotification::query()->where('contactId', $id)->count();
        $advance = (float) Expense::query()->tap($hasClient)->where('kind', 'ADVANCE')->sum('value');
        $used = (float) Expense::query()->tap($hasClient)->where('kind', '!=', 'ADVANCE')->sum('value');
        $expenseCount = Expense::query()->tap($hasClient)->count();
        $honoraries = Honorary::query()->tap($hasClient)->get(['id', 'status', 'value', 'receivedValue', 'clientId', 'billId']);
        $honTotal = (float) $honoraries->where('status', '!=', 'CANCELED')->sum('value');
        $visible = $matterRows->filter(static fn ($x) => Permissions::canViewMatter($m, $x));

        return [
            'counts' => [
                'documents' => $documents,
                'consultations' => $consultations,
                'matters' => $visible->count(),
                'activeMatters' => $visible->where('status', 'ACTIVE')->count(),
                'expenses' => $seeMoney ? $expenseCount : null,
                'honoraries' => $seeMoney ? $honoraries->count() : null,
                'notifications' => $notifications,
            ],
            'expenses' => $seeMoney ? ['advanced' => self::money($advance), 'used' => self::money($used), 'balance' => self::money($advance - $used)] : null,
            // Os dois líquidos, como em Honorários: a retenção que cada fatura teve ou terá.
            'honoraries' => $seeMoney ? [
                'gross' => self::money($honTotal),
                'billedReceived' => Money::fromCents(BillingService::billedNetCents($honoraries->whereIn('status', ['BILLED', 'RECEIVED']))),
                'toBill' => Money::fromCents(BillingService::toBillNetCents($honoraries->where('status', 'TO_BILL'))),
            ] : null,
        ];
    }

    /** @param iterable<string|null> $ids @return array<string, string> */
    private function userNames(iterable $ids): array
    {
        $unique = array_values(array_unique(array_filter([...$ids])));
        if ($unique === []) {
            return [];
        }

        return User::admin()->whereIn('id', $unique)->pluck('name', 'id')->all();
    }

    /**
     * Listas das abas do detalhe. Sem `limit`, as mais recentes em lista (clientes antigos); com ele, página
     * `{ items, nextCursor, total }`.
     *
     * @param  array{limit?: int, cursor?: string, kind?: string}  $q
     * @return array<mixed>
     */
    public function related(string $id, string $kind, array $q = []): array
    {
        $this->findOr404($id);
        $m = Ctx::member();
        if (in_array($kind, ['expenses', 'honoraries'], true)) {
            FeatureAccess::require('billing', Ctx::tenantId());
            if (! Permissions::can($m, 'honoraries.access')) {
                throw Errors::forbidden();
            }
        }
        $billing = ActivityUtils::visibleBillingWhere($m);
        $matterLabel = 'matter:id,title,visibility,createdById,responsibleId,responsibleTeamId,teamId';
        $page = static function (Builder $query, int $most, callable $present) use ($q): array {
            $limit = $q['limit'] ?? null;
            if (! $limit) {
                return $present($query->limit($most)->get());
            }
            $offset = Pagination::decodeCursor($q['cursor'] ?? null);
            $total = (clone $query)->toBase()->getCountForPagination();

            return Pagination::toPage($present($query->offset($offset)->limit($limit + 1)->get()), $offset, $limit, $total);
        };

        switch ($kind) {
            case 'matters':
                $query = Matter::query()->where(ActivityUtils::visibleMatterWhere($m))->whereHas('parties', static fn ($w) => $w->where('contactId', $id))
                    ->select(['id', 'title', 'type', 'status', 'cnjNumber', 'responsibleId', 'responsibleTeamId', 'lastMovementAt', 'actionType', 'courtForum'])
                    ->with(['parties' => static fn ($w) => $w->where('contactId', $id)->select(['matterId', 'isClient', 'roleId']), 'responsibleTeam:id,name'])
                    ->orderByDesc('updatedAt')->orderBy('id');

                return $page($query, 200, function ($rows) {
                    $names = $this->userNames($rows->pluck('responsibleId'));

                    return $rows->map(static function (Matter $matter) use ($names) {
                        $row = $matter->toArray();
                        $isClient = $matter->parties->contains('isClient', true);
                        unset($row['parties'], $row['responsibleTeam']);
                        $responsible = $matter->responsibleTeam ? "Equipe {$matter->responsibleTeam->name}" : ($names[$matter->responsibleId] ?? null);

                        return $row + ['isClient' => $isClient, 'responsibleName' => $responsible];
                    })->all();
                });

            case 'consultations':
                $query = Consultation::query()->whereRaw('? = ANY("clientIds")', [$id])->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($m))
                    ->select(['id', 'subject', 'status', 'responsibleId', 'lastNoteAt', 'createdAt', 'matterId'])->orderByDesc('updatedAt')->orderBy('id');

                return $page($query, 200, function ($rows) {
                    $names = $this->userNames($rows->pluck('responsibleId'));

                    return $rows->map(static fn ($r) => $r->toArray() + ['responsibleName' => $names[$r->responsibleId] ?? null])->all();
                });

            case 'documents':
                $query = Document::query()->where('contactId', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere($m))
                    ->select(['id', 'kind', 'description', 'fileName', 'url', 'mimeType', 'sizeBytes', 'createdAt', 'responsibleId'])->orderByDesc('createdAt')->orderBy('id');

                return $page($query, 200, function ($rows) {
                    $names = $this->userNames($rows->pluck('responsibleId'));

                    return $rows->map(static fn ($r) => array_merge($r->toArray(), ['sizeBytes' => $r->sizeBytes === null ? null : (int) $r->sizeBytes, 'responsibleName' => $names[$r->responsibleId] ?? null]))->all();
                });

            case 'expenses':
                // O saldo corre por todos os lançamentos do cliente, do mais antigo ao mais novo; a página e o tipo só recortam.
                $all = Expense::query()->where('clientId', $id)->whereNull('deletedAt')->where($billing)
                    ->selectRaw('"Expense".*, sum(CASE WHEN kind = \'ADVANCE\' THEN value ELSE -value END) OVER (ORDER BY date, id) AS "clientBalance"');
                $query = Expense::query()->fromSub($all, 'Expense')
                    ->when($q['kind'] ?? null, static fn ($w, $k) => $k === 'ADVANCE' ? $w->where('kind', 'ADVANCE') : $w->where('kind', '<>', 'ADVANCE'))
                    ->orderByDesc('date')->orderByDesc('id')->with(['bill:id,number', $matterLabel]);

                return $page($query, 300, static fn ($rows) => $rows->map(static fn (Expense $r) => ['id' => $r->id, 'kind' => $r->kind, 'date' => $r->date, 'description' => $r->description, 'status' => $r->status, 'value' => $r->value, 'billNumber' => $r->bill?->number, 'matterTitle' => MatterAccess::visibleMatterLabel($r->matter)['title'] ?? null, 'clientBalance' => (string) $r->getAttribute('clientBalance')])->all());

            case 'honoraries':
                $query = Honorary::query()->where('clientId', $id)->whereNull('deletedAt')->where($billing)
                    ->orderByDesc('dueDate')->orderByDesc('createdAt')->orderBy('id')->with([$matterLabel]);

                return $page($query, 300, function ($rows) {
                    $names = $this->userNames($rows->pluck('responsibleId'));

                    return $rows->map(static fn ($r) => ['id' => $r->id, 'kind' => $r->kind, 'status' => $r->status, 'dueDate' => $r->dueDate, 'description' => $r->description, 'value' => $r->value, 'receivedValue' => $r->receivedValue, 'matterTitle' => MatterAccess::visibleMatterLabel($r->matter)['title'] ?? null, 'responsibleName' => $names[$r->responsibleId] ?? null])->all();
                });

            default:
                throw Errors::notFound();
        }
    }

    // ---------------- Notificações ao cliente ----------------

    public function notifications(string $id): mixed
    {
        $this->findOr404($id);

        return ContactNotification::query()->where('contactId', $id)->orderBy('createdAt')->get()->makeHidden(['sentHearings', 'mergedIds']);
    }

    public function addNotification(string $id, array $input): ContactNotification
    {
        $this->findOr404($id);
        if (ContactNotification::query()->where('contactId', $id)->where('type', $input['type'])->where('email', $input['email'])->exists()) {
            throw Errors::field('email', 'Esta notificação já está cadastrada para este e-mail.');
        }
        $n = ContactNotification::query()->create(['tenantId' => Ctx::tenantId(), 'contactId' => $id, 'type' => $input['type'], 'email' => $input['email']]);
        $this->audit->log(['action' => 'contact.notification.create', 'entity' => 'ContactNotification', 'entityId' => $n->id, 'after' => ['contactId' => $id, 'type' => $n->type, 'email' => $n->email]]);

        return $n;
    }

    public function removeNotification(string $id, string $notificationId): void
    {
        $n = ContactNotification::query()->where('id', $notificationId)->where('contactId', $id)->first();
        if (! $n) {
            throw Errors::notFound('Notificação não encontrada.');
        }
        $n->delete();
        $this->audit->log(['action' => 'contact.notification.delete', 'entity' => 'ContactNotification', 'entityId' => $notificationId, 'before' => ['contactId' => $id, 'type' => $n->type, 'email' => $n->email]]);
    }

    // ---------------- Exportação / importação ----------------

    public function exportXlsx(array $q): string
    {
        [$where, $bindings] = $this->where($q);

        // Uma transação para os ids e as linhas (mesmo retrato); as linhas são lidas em blocos e gravadas na planilha
        // uma a uma, sem montar os 20.000 contatos em memória (§10.7 da revisão funcional).
        return Db::tx(function () use ($where, $bindings) {
            $ids = array_column(Db::app()->select("SELECT id FROM \"Contact\" WHERE $where ORDER BY name ASC, id ASC LIMIT 20001", $bindings), 'id');
            if (count($ids) > 20000) {
                throw Errors::rule('EXPORT_LIMIT_EXCEEDED', 'A exportação permite até 20.000 contatos. Refine os filtros e tente novamente.');
            }
            $this->audit->log(['action' => 'contact.export', 'entity' => 'Contact', 'after' => ['count' => count($ids)]]);
            $rows = (static function () use ($ids) {
                foreach (array_chunk($ids, 500) as $chunk) {
                    $contacts = Contact::query()->whereIn('id', $chunk)->orderBy('name')->orderBy('id')
                        ->get(['id', 'name', 'nickname', 'kind', 'isClient', 'documents', 'phones', 'emails', 'addresses', 'createdAt']);
                    foreach ($contacts as $c) {
                        yield self::exportRow($c);
                    }
                    unset($contacts);
                }
            })();

            return Reports::buildXlsx('Contatos', [
                ['header' => 'Nome', 'key' => 'name', 'width' => 36],
                ['header' => 'Apelido / Nome fantasia', 'key' => 'nickname', 'width' => 24],
                ['header' => 'Tipo', 'key' => 'kind', 'width' => 16],
                ['header' => 'Perfil', 'key' => 'profile', 'width' => 12],
                ['header' => 'CPF/CNPJ', 'key' => 'doc', 'width' => 20],
                ['header' => 'Telefone', 'key' => 'phone', 'width' => 28],
                ['header' => 'E-mail', 'key' => 'email', 'width' => 30],
                ['header' => 'Cidade/UF', 'key' => 'city', 'width' => 22],
                ['header' => 'Criado em', 'key' => 'createdAt', 'type' => 'date', 'width' => 14],
            ], $rows);
        });
    }

    /** @return array<string, mixed> */
    private static function exportRow(Contact $c): array
    {
        $docs = (array) ($c->documents ?? []);
        $phone = ($c->phones ?? [])[0] ?? null;
        $address = ($c->addresses ?? [])[0] ?? null;
        $document = Js::truthy($docs['cpf'] ?? null) ? $docs['cpf'] : (Js::truthy($docs['cnpj'] ?? null) ? $docs['cnpj'] : null);

        return [
            'name' => $c->name,
            'nickname' => $c->nickname,
            'kind' => $c->kind === 'PERSON' ? 'Pessoa física' : 'Pessoa jurídica',
            'profile' => $c->isClient ? 'Cliente' : 'Contato',
            'doc' => $document ? Validators::formatCpfCnpj($document) : '',
            'phone' => $phone ? $phone['number'].(! empty($phone['type']) ? ' ('.(Schemas::CONTACT_PHONE_TYPE_LABEL[$phone['type']] ?? $phone['type']).')' : '') : '',
            'email' => ($c->emails ?? [])[0]['address'] ?? '',
            'city' => $address ? implode('/', array_filter([$address['city'] ?? null, $address['state'] ?? null], Js::truthy(...))) : '',
            'createdAt' => $c->createdAt,
        ];
    }

    /** Importação CSV com cabeçalho `nome,tipo,cliente,cpf_cnpj,email,telefone` (separador , ou ;). */
    /**
     * Campos da importação de contatos e os nomes de cabeçalho aceitos para cada um (o mapeamento automático, quando a
     * pessoa não escolhe as colunas na tela, e a planilha modelo).
     */
    public const IMPORT_FIELDS = [
        'name' => ['nome', 'nome completo', 'razão social', 'name'],
        'kind' => ['tipo', 'tipo de pessoa', 'pessoa'],
        'isClient' => ['cliente', 'é cliente'],
        'document' => ['cpf_cnpj', 'cpf/cnpj', 'cpf', 'cnpj', 'documento'],
        'email' => ['email', 'e-mail'],
        'phone' => ['telefone', 'celular', 'fone', 'whatsapp'],
    ];

    /** Prévia da planilha: cabeçalho, as primeiras linhas e o mapeamento sugerido. */
    public function importPreview(?UploadFile $file): array
    {
        $sheet = SheetReader::read($file, 'contatos');

        return [
            'header' => $sheet['header'],
            'rows' => array_map(static fn ($r) => $r['cells'], array_slice($sheet['rows'], 0, 5)),
            'total' => count($sheet['rows']),
            'mapping' => (object) SheetReader::columns($sheet['header'], self::IMPORT_FIELDS, null),
        ];
    }

    /**
     * Importa contatos de CSV ou XLSX. `$mapping` (campo → coluna) vem do passo de mapeamento; sem ele, as colunas são
     * reconhecidas pelo cabeçalho. Linhas inválidas voltam com o motivo e em CSV, para corrigir e reenviar.
     *
     * @param  array<string, mixed>|null  $mapping
     */
    public function importCsv(?UploadFile $file, ?array $mapping = null): array
    {
        $sheet = SheetReader::read($file, 'contatos');
        $header = $sheet['header'];
        $cols = SheetReader::columns($header, self::IMPORT_FIELDS, $mapping);
        if (! isset($cols['name'])) {
            throw Errors::field('file', $mapping === null ? 'Cabeçalho inválido. Use: nome,tipo,cliente,cpf_cnpj,email,telefone' : 'Escolha a coluna do nome.');
        }
        $norm = static fn (string $s) => SheetReader::norm($s);
        $errors = [];
        $toCreate = [];
        // Retrato dos contatos que já existiam, antes de gravar a planilha (para o aviso de repetidos).
        $existing = $this->duplicates->index();
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        foreach ($sheet['rows'] as ['cells' => $cells, 'line' => $lineNo]) {
            $get = static fn (string $field) => isset($cols[$field]) ? Js::trim((string) ($cells[$cols[$field]] ?? '')) : '';
            $name = $get('name');
            if ($name === '') {
                $errors[] = ['line' => $lineNo, 'message' => 'Nome obrigatório'];

                continue;
            }
            $tipo = $norm($get('kind'));
            $doc = Validators::cleanCpfCnpj($get('document'));
            $kind = str_starts_with($tipo, 'pj') || str_contains($tipo, 'jurid') || str_contains($tipo, 'empresa') || strlen($doc) === 14 ? 'COMPANY' : 'PERSON';
            $documents = [];
            if ($doc !== '') {
                if (strlen($doc) === 11 && Validators::isValidCpf($doc)) {
                    $documents['cpf'] = $doc;
                } elseif (strlen($doc) === 14 && Validators::isValidCnpj($doc)) {
                    $documents['cnpj'] = $doc;
                } else {
                    $errors[] = ['line' => $lineNo, 'message' => 'CPF/CNPJ inválido'];

                    continue;
                }
            }
            $email = mb_strtolower($get('email'));
            if ($email !== '' && ! Validators::isValidEmail($email)) {
                $errors[] = ['line' => $lineNo, 'message' => 'E-mail inválido'];

                continue;
            }
            $phone = $get('phone');
            $toCreate[] = [
                'id' => Cuid::generate(),
                'tenantId' => $tenantId,
                'createdById' => $userId,
                'name' => mb_substr($name, 0, 200),
                'kind' => $kind,
                'isClient' => in_array($norm($get('isClient')), ['sim', 's', 'true', '1', 'cliente', 'x'], true),
                'documents' => Js::obj($documents),
                'emails' => $email !== '' ? [['type' => 'BUSINESS', 'address' => $email]] : [],
                'phones' => $phone !== '' ? [['type' => 'MOBILE_BUSINESS', 'number' => $phone, 'operator' => null]] : [],
            ];
        }
        if ($toCreate !== []) {
            Contact::insertRows($toCreate);
            // Cadastro de cada contato no histórico da ficha, com a origem "importação" (um registro por contato, em lote).
            $now = Carbon::now();
            AuditLog::insertRows(array_map(static fn (array $c) => [
                'tenantId' => $tenantId, 'actorId' => $userId, 'action' => 'contact.create', 'entity' => 'Contact', 'entityId' => $c['id'],
                'after' => ['name' => $c['name'], 'kind' => $c['kind'], 'isClient' => $c['isClient']], 'source' => 'IMPORT', 'createdAt' => $now,
            ], $toCreate), 'admin');
        }
        // Aviso (não bloqueio) das linhas com CPF/CNPJ, e-mail ou telefone de um contato que já existia ou que apareceu
        // antes na mesma planilha.
        $rejectedLines = array_flip(array_column($errors, 'line'));
        $accepted = [];
        foreach ($sheet['rows'] as ['cells' => $cells, 'line' => $lineNo]) {
            if (! isset($rejectedLines[$lineNo])) {
                $get = static fn (string $field) => isset($cols[$field]) ? Js::trim((string) ($cells[$cols[$field]] ?? '')) : '';
                $accepted[] = ['line' => $lineNo, 'name' => $get('name'), 'document' => $get('document'), 'email' => $get('email'), 'phone' => $get('phone')];
            }
        }
        $duplicates = $this->duplicates->importWarnings($accepted, $existing);
        $this->audit->log(['action' => 'contact.import', 'entity' => 'Contact', 'after' => ['created' => count($toCreate), 'errors' => count($errors), 'file' => $file?->originalname, 'format' => $sheet['format']]]);
        $rejected = array_flip(array_column($errors, 'line'));
        $rejectedCells = array_values(array_map(static fn ($r) => $r['cells'], array_filter($sheet['rows'], static fn ($r) => isset($rejected[$r['line']]))));
        $rejectedCsv = $errors !== [] ? SheetReader::toCsv($header, $rejectedCells) : '';

        return ['created' => count($toCreate), 'errors' => $errors, 'rejectedCsv' => $rejectedCsv, 'duplicates' => $duplicates];
    }
}
