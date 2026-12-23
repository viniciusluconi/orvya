<?php

namespace App\Modules\Billing;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\Http;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\Bill;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Expense;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\OfficeBillingSettings;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Documents\Files;
use App\Modules\Financial\EntriesService;
use App\Modules\Tenants\PlanLimitsService;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/** Honorários, despesas, anexos e KPIs de faturamento (billing.service.ts). */
class BillingService
{
    public function __construct(
        private StorageService $storage,
        private PlanLimitsService $limits,
        private AuditService $audit,
    ) {}

    /** Pré-condição gravada junto da alteração: a fatura marca o item como faturado na mesma linha. */
    private static function unbilledHonorary($q): void
    {
        $q->whereNull('billId')->whereNotIn('status', ['BILLED', 'RECEIVED']);
    }

    private static function unbilledExpense($q): void
    {
        $q->whereNull('billId')->whereNotIn('status', ['BILLED', 'REIMBURSED']);
    }

    /** Campos de honorário e despesa que a auditoria guarda. */
    private const AUDITED = ['kind', 'description', 'dueDate', 'date', 'value', 'successPct', 'alertOnClose', 'recurringMonthly', 'matterId', 'consultationId', 'clientId', 'responsibleId', 'status'];

    /** Retrato do item para a auditoria, com a data pura como aparece na tela. @return array<string, mixed> */
    private static function auditView(Honorary|Expense $row): array
    {
        $view = array_intersect_key($row->attributesToArray(), array_flip(self::AUDITED));
        foreach (['dueDate', 'date'] as $field) {
            if (isset($view[$field])) {
                $view[$field] = BillingUtil::isoOf($view[$field]);
            }
        }

        return $view;
    }

    /** Registra só o que a edição mudou; salvar sem mudar nada não deixa registro. */
    private function auditChange(string $action, Honorary|Expense $before, Honorary|Expense $after): void
    {
        [$old, $new] = [self::auditView($before), self::auditView($after)];
        $changed = array_filter($new, static fn ($value, string $field) => $value !== ($old[$field] ?? null), ARRAY_FILTER_USE_BOTH);
        if ($changed !== []) {
            $this->audit->log(['action' => $action, 'entity' => class_basename($after), 'entityId' => $after->id, 'before' => array_intersect_key($old, $changed), 'after' => $changed], 'pgsql');
        }
    }

    /** @param Collection<int, covariant Honorary|Expense> $rows */
    private function auditCreated(string $action, Collection $rows): void
    {
        $this->audit->logMany($rows->map(static fn ($row) => ['action' => $action, 'entity' => class_basename($row), 'entityId' => $row->id, 'after' => self::auditView($row)])->all(), 'pgsql');
    }

    // ------------------------------------------------------------------ comuns

    /** Valida vínculos (processo/caso, atendimento, cliente, responsável) no escritório. */
    public function assertLinks(array $l): void
    {
        if (Js::truthy($l['matterId'] ?? null) && ! Matter::query()->where('id', $l['matterId'])->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->first(['id'])) {
            throw Errors::field('matterId', 'Processo ou caso não encontrado');
        }
        if (Js::truthy($l['consultationId'] ?? null) && ! Consultation::query()->where('id', $l['consultationId'])->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere(Ctx::member()))->first(['id'])) {
            throw Errors::field('consultationId', 'Atendimento não encontrado');
        }
        if (Js::truthy($l['clientId'] ?? null) && ! Contact::query()->where('id', $l['clientId'])->whereNull('deletedAt')->first(['id'])) {
            throw Errors::field('clientId', 'Cliente não encontrado');
        }
        if (Js::truthy($l['responsibleId'] ?? null)) {
            $m = Membership::admin()->where('tenantId', Ctx::tenantId())->where('userId', $l['responsibleId'])->where('status', 'ACTIVE')->where('isCustomerPortal', false)->first();
            if (! $m) {
                throw Errors::field('responsibleId', 'Responsável não encontrado');
            }
        }
    }

    /**
     * Só os vínculos que a edição troca: o formulário manda todos de volta, e o processo restrito, o cliente na lixeira
     * ou o responsável que saiu do escritório, já gravados no item, não impedem corrigir o resto.
     *
     * @return array<string, mixed>
     */
    private static function changedLinks(Honorary|Expense $row, array $input): array
    {
        return array_filter(
            array_intersect_key($input, array_flip(['matterId', 'consultationId', 'clientId', 'responsibleId'])),
            static fn ($id, string $field) => $id !== $row->{$field},
            ARRAY_FILTER_USE_BOTH,
        );
    }

    /** Nomes de cliente, processo e atendimento para as listas. @param iterable<Honorary|Expense> $rows @return Closure(Honorary|Expense): array<string, mixed> */
    private function labels(iterable $rows): Closure
    {
        $rows = Collection::make($rows);
        $ids = static fn (string $k) => $rows->pluck($k)->filter(Js::truthy(...))->unique()->values()->all();
        $clientIds = $ids('clientId');
        $matterIds = $ids('matterId');
        $consultationIds = $ids('consultationId');
        $clients = $clientIds !== [] ? Contact::query()->whereIn('id', $clientIds)->get(['id', 'name'])->keyBy('id') : Collection::make();
        $matters = $matterIds !== [] ? Matter::query()->whereIn('id', $matterIds)->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->get(['id', 'title', 'type'])->keyBy('id') : Collection::make();
        $consultations = $consultationIds !== [] ? Consultation::query()->whereIn('id', $consultationIds)->where(ActivityUtils::visibleConsultationWhere(Ctx::member()))->get(['id', 'subject'])->keyBy('id') : Collection::make();

        return static fn ($r) => [
            'client' => $clients->get($r->clientId)?->toArray(),
            'matter' => $r->matterId ? $matters->get($r->matterId)?->toArray() : null,
            'consultation' => $r->consultationId ? $consultations->get($r->consultationId)?->toArray() : null,
        ];
    }

    private function commonWhere(array $q): Closure
    {
        $member = Ctx::member();

        return static function ($w) use ($q, $member) {
            $w->whereNull('deletedAt')->where(ActivityUtils::visibleBillingWhere($member));
            foreach (['clientId', 'matterId', 'consultationId', 'responsibleId'] as $field) {
                if (Js::truthy($q[$field] ?? null)) {
                    $w->where($field, $q[$field]);
                }
            }
            if (! empty($q['status'])) {
                $w->whereIn('status', $q['status']);
            }
            $term = Js::trim((string) ($q['q'] ?? ''));
            if ($term !== '') {
                $w->whereRaw(Db::textLike('description'), ['%'.Db::likeEscape($term).'%']);
            }
        };
    }

    /** Linha acessível por id: mesma visibilidade das listas, para leitura, escrita e anexos. */
    private function visibleOne(string $id): Closure
    {
        $member = Ctx::member();

        return static fn ($w) => $w->where('id', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleBillingWhere($member));
    }

    private function range($query, string $column, array $q): void
    {
        if (Js::truthy($q['from'] ?? null)) {
            $query->where($column, '>=', BillingUtil::dateOf($q['from']));
        }
        if (Js::truthy($q['to'] ?? null)) {
            $query->where($column, '<=', BillingUtil::dateOf($q['to']));
        }
    }

    // ------------------------------------------------------------------ honorários

    public function listHonoraries(array $q): array
    {
        $query = Honorary::query()->where($this->commonWhere($q));
        if (Js::truthy($q['kind'] ?? null)) {
            $query->where('kind', $q['kind']);
        }
        $this->range($query, 'dueDate', $q);
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $rows = (clone $query)->orderByRaw('"dueDate" ASC NULLS LAST')->orderBy('createdAt')->orderBy('id')->offset($offset)->limit($q['limit'] + 1)->get();
        $total = (clone $query)->count();
        $lab = $this->labels($rows);

        return Pagination::toPage($rows->map(static fn (Honorary $h) => array_merge($h->toArray(), $lab($h)))->all(), $offset, $q['limit'], $total);
    }

    public function getHonorary(string $id): array
    {
        $h = Honorary::query()->where($this->visibleOne($id))->first();
        if (! $h) {
            throw Errors::notFound('Honorário não encontrado.');
        }
        $lab = $this->labels([$h]);

        return array_merge($h->toArray(), $lab($h));
    }

    /** @return list<array<string, mixed>> */
    public function createHonoraries(array $input): array
    {
        $this->assertLinks($input);
        $base = ['tenantId' => Ctx::tenantId(), 'matterId' => $input['matterId'], 'consultationId' => $input['consultationId'], 'clientId' => $input['clientId'], 'responsibleId' => $input['responsibleId']];
        $data = [];
        if ($input['kind'] === 'SUCCESS_PERCENTAGE') {
            $data[] = $base + ['id' => (string) Str::uuid(), 'kind' => 'SUCCESS_PERCENTAGE', 'description' => $input['description'], 'successPct' => (string) $input['successPct'], 'alertOnClose' => $input['alertOnClose'], 'status' => 'PENDING_SUCCESS'];
        } else {
            foreach ($input['items'] as $row) {
                $occurrences = $row['recurringMonthly'] ? 12 : 1;
                for ($i = 0; $i < $occurrences; $i++) {
                    $data[] = $base + [
                        'id' => (string) Str::uuid(),
                        'kind' => 'FIXED',
                        'description' => $occurrences > 1 ? $row['description'].' ('.($i + 1).'/12)' : $row['description'],
                        'dueDate' => BillingUtil::dateOf(BillingUtil::addMonthsIso($row['dueDate'], $i)),
                        'value' => $row['value'],
                        'recurringMonthly' => $row['recurringMonthly'],
                        'status' => 'TO_BILL',
                    ];
                }
            }
        }
        $rows = Db::tx(function () use ($data) {
            Honorary::insertRows($data);
            $rows = Honorary::query()->whereIn('id', array_column($data, 'id'))->orderBy('dueDate')->get();
            $this->auditCreated('honorary.create', $rows);

            return $rows;
        });
        $lab = $this->labels($rows);

        return $rows->map(static fn (Honorary $h) => array_merge($h->toArray(), $lab($h)))->all();
    }

    /**
     * O que o cadastro exige, a edição não apaga. Sem processo nem atendimento, o honorário de processo restrito ficaria
     * visível a quem não vê o processo. O que já estava sem vínculo ou sem data continua editável.
     */
    private static function assertRequired(Honorary $h, array $input): void
    {
        $lost = static fn (string $field) => array_key_exists($field, $input) && ! Js::truthy($input[$field]) && Js::truthy($h->{$field});
        $kept = static fn (string $field) => Js::truthy(array_key_exists($field, $input) ? $input[$field] : $h->{$field});
        $errors = [];
        if (($lost('matterId') || $lost('consultationId')) && ! $kept('matterId') && ! $kept('consultationId')) {
            $errors[] = 'matterId';
        }
        foreach ($h->kind === 'SUCCESS_PERCENTAGE' ? ['successPct'] : ['dueDate', 'value'] as $field) {
            if ($lost($field)) {
                $errors[] = $field;
            }
        }
        if ($errors !== []) {
            throw Errors::validation(array_map(static fn (string $path) => ['path' => $path, 'message' => 'Obrigatório'], $errors));
        }
    }

    public function updateHonorary(string $id, array $input): array
    {
        $h = Honorary::query()->where($this->visibleOne($id))->first();
        if (! $h) {
            throw Errors::notFound('Honorário não encontrado.');
        }
        if (Js::truthy($h->billId) || $h->status === 'BILLED' || $h->status === 'RECEIVED') {
            throw Errors::conflict('HONORARY_BILLED', 'Honorário já faturado não pode ser alterado. Cancele a fatura antes.');
        }
        self::assertRequired($h, $input);
        $this->assertLinks(self::changedLinks($h, $input));
        $data = [];
        if (array_key_exists('description', $input)) {
            $data['description'] = $input['description'];
        }
        if (array_key_exists('dueDate', $input)) {
            $data['dueDate'] = Js::truthy($input['dueDate']) ? BillingUtil::dateOf($input['dueDate']) : null;
        }
        if (array_key_exists('value', $input)) {
            $data['value'] = $input['value'];
        }
        if (array_key_exists('successPct', $input)) {
            $data['successPct'] = $input['successPct'] === null ? null : (string) $input['successPct'];
        }
        foreach (['alertOnClose', 'recurringMonthly', 'matterId', 'consultationId'] as $field) {
            if (array_key_exists($field, $input)) {
                $data[$field] = $input[$field];
            }
        }
        foreach (['clientId', 'responsibleId'] as $field) {
            if (Js::truthy($input[$field] ?? null)) {
                $data[$field] = $input[$field];
            }
        }
        $value = array_key_exists('value', $input) ? $input['value'] : $h->value;
        $data['status'] = Js::truthy($value) && Js::number($value) > 0 ? 'TO_BILL' : ($h->kind === 'SUCCESS_PERCENTAGE' ? 'PENDING_SUCCESS' : 'TO_BILL');
        // Condicional: uma fatura criada entre a leitura e a gravação não pode receber o item alterado.
        Db::tx(function () use ($h, $id, $data) {
            $changed = Honorary::query()->where('id', $id)->whereNull('deletedAt')->where(self::unbilledHonorary(...))->update($data);
            if (! $changed) {
                throw Errors::conflict('HONORARY_BILLED', 'Honorário já faturado não pode ser alterado. Cancele a fatura antes.');
            }
            $this->auditChange('honorary.update', $h, Honorary::query()->findOrFail($id));
        });

        return $this->getHonorary($id);
    }

    public function deleteHonorary(string $id): void
    {
        $h = Honorary::query()->where($this->visibleOne($id))->first();
        if (! $h) {
            throw Errors::notFound('Honorário não encontrado.');
        }
        if (Js::truthy($h->billId) || $h->status === 'BILLED' || $h->status === 'RECEIVED') {
            throw Errors::conflict('HONORARY_BILLED', 'Honorário faturado não pode ser excluído. Cancele a fatura antes.');
        }
        $removed = Honorary::query()->where('id', $id)->whereNull('deletedAt')->where(self::unbilledHonorary(...))->update(['deletedAt' => Carbon::now()]);
        if (! $removed) {
            throw Errors::conflict('HONORARY_BILLED', 'Honorário faturado não pode ser excluído. Cancele a fatura antes.');
        }
        $this->audit->log(['action' => 'honorary.delete', 'entity' => 'Honorary', 'entityId' => $id, 'before' => ['description' => $h->description, 'value' => $h->value]]);
    }

    // ------------------------------------------------------------------ despesas

    public function listExpenses(array $q): array
    {
        $query = Expense::query()->where($this->commonWhere($q));
        if (Js::truthy($q['kind'] ?? null)) {
            $query->where('kind', $q['kind']);
        }
        $this->range($query, 'date', $q);
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $rows = (clone $query)->orderBy('date', 'desc')->orderBy('createdAt', 'desc')->orderBy('id', 'desc')->offset($offset)->limit($q['limit'] + 1)->get();
        $total = (clone $query)->count();
        $lab = $this->labels($rows);

        return Pagination::toPage($rows->map(fn (Expense $e) => $this->expenseOut($e, $lab))->all(), $offset, $q['limit'], $total);
    }

    private function expenseOut(Expense $e, Closure $lab): array
    {
        // Como no lançamento: as chaves do armazenamento ficam no servidor; o anexo é identificado por um hash estável (§10.7).
        $out = $e->toArray();
        unset($out['attachmentKeys']);
        $attachments = [];
        foreach ($e->attachmentKeys as $index => $key) {
            $attachments[] = ['id' => EntriesService::attachmentId($key), 'index' => $index, 'name' => BillingUtil::attachmentName($key)];
        }

        return array_merge($out, ['attachments' => $attachments], $lab($e));
    }

    public function getExpense(string $id): array
    {
        $e = Expense::query()->where($this->visibleOne($id))->first();
        if (! $e) {
            throw Errors::notFound('Despesa não encontrada.');
        }

        return $this->expenseOut($e, $this->labels([$e]));
    }

    /** Armazena anexos (contam no espaço usado pelo escritório, como os documentos). @param list<UploadFile> $files @return list<string> */
    private function storeAttachments(array $files): array
    {
        if ($files === []) {
            return [];
        }
        $this->limits->reserveStorage(self::totalSize($files));
        $keys = [];
        try {
            foreach ($files as $f) {
                $name = Files::fixFileName($f->originalname);
                $key = $this->storage->key(Ctx::tenantId(), 'expenses').'/'.rawurlencode(Files::safeName($name));
                $this->storage->put($key, $f->buffer, $f->mimetype !== '' ? $f->mimetype : 'application/octet-stream');
                $keys[] = $key;
            }
        } catch (Throwable $error) {
            $this->discardAttachments($keys, $files);
            throw $error;
        }

        return $keys;
    }

    /** @param list<UploadFile> $files */
    private static function totalSize(array $files): int
    {
        return array_sum(array_map(static fn (UploadFile $f) => $f->size, $files));
    }

    /** Desfaz um envio que não foi gravado: apaga os arquivos e devolve o espaço reservado. @param list<string> $keys @param list<UploadFile> $files */
    private function discardAttachments(array $keys, array $files): void
    {
        foreach ($keys as $key) {
            try {
                $this->storage->remove($key);
            } catch (Throwable) {
                // A limpeza não esconde o erro principal.
            }
        }
        try {
            $this->limits->addStorage(-self::totalSize($files));
        } catch (Throwable $cleanup) {
            Log::warning('Falha ao reverter uso de armazenamento: '.$cleanup->getMessage());
        }
    }

    /**
     * Anexos por linha: campo `files.<i>`/`files[<i>]` → linha i; `files`/`file` → primeira linha.
     * O PHP troca o ponto do nome do campo por sublinhado (`files_1`), por isso o sublinhado também vale. Vários arquivos
     * na mesma linha chegam como `files.0[]` (o cliente da interface acrescenta `[]`), ou seja, `files_0[0]`, `files_0[1]`.
     *
     * @param  list<array{fieldname: string, file: UploadFile}>  $files
     * @return array<int, list<UploadFile>>
     */
    public static function filesByRow(array $files): array
    {
        $map = [];
        foreach ($files as $f) {
            if (! preg_match('/^files?(?:[._\[](\d+)\]?)?(?:\[\d+\])?$/D', $f['fieldname'], $m)) {
                continue;
            }
            $i = isset($m[1]) ? (int) $m[1] : 0;
            $map[$i][] = $f['file'];
        }

        return $map;
    }

    /** Grava todas as linhas ou nenhuma: a tela mantém o formulário e reenvia tudo. @param list<array{fieldname: string, file: UploadFile}> $files @return list<array<string, mixed>> */
    public function createExpenses(array $input, array $files = []): array
    {
        $this->assertLinks($input);
        $byRow = array_intersect_key(self::filesByRow($files), $input['items']);
        // Um envio só: ou todos os arquivos chegam ao armazenamento, ou nenhum fica.
        $sent = array_merge(...array_values($byRow));
        $keys = $this->storeAttachments($sent);
        $ids = [];
        try {
            Db::tx(function () use ($input, $byRow, $keys, &$ids) {
                $offsets = [];
                foreach ($byRow as $i => $rowFiles) {
                    $offsets[$i] = array_splice($keys, 0, count($rowFiles));
                }
                foreach ($input['items'] as $i => $row) {
                    $e = Expense::query()->create([
                        'tenantId' => Ctx::tenantId(),
                        'kind' => $input['kind'],
                        'date' => BillingUtil::dateOf($row['date']),
                        'value' => $row['value'],
                        'description' => $row['description'],
                        'attachmentKeys' => $offsets[$i] ?? [],
                        'status' => $input['kind'] === 'ADVANCE' ? 'ADVANCED' : 'TO_REIMBURSE',
                        'matterId' => $input['matterId'],
                        'consultationId' => $input['consultationId'],
                        'clientId' => $input['clientId'],
                        'responsibleId' => $input['responsibleId'],
                    ]);
                    $ids[] = $e->id;
                }
                $this->auditCreated('expense.create', Expense::query()->whereIn('id', $ids)->get());
            });
        } catch (Throwable $error) {
            $this->discardAttachments($keys, $sent);
            throw $error;
        }
        $rows = Expense::query()->whereIn('id', $ids)->orderBy('date')->get();
        $lab = $this->labels($rows);

        return $rows->map(fn (Expense $e) => $this->expenseOut($e, $lab))->all();
    }

    public function updateExpense(string $id, array $input): array
    {
        $e = Expense::query()->where($this->visibleOne($id))->first();
        if (! $e) {
            throw Errors::notFound('Despesa não encontrada.');
        }
        if (Js::truthy($e->billId) || $e->status === 'BILLED' || $e->status === 'REIMBURSED') {
            throw Errors::conflict('EXPENSE_BILLED', 'Despesa já faturada não pode ser alterada. Cancele a fatura antes.');
        }
        $this->assertLinks(self::changedLinks($e, $input));
        $data = [];
        if (Js::truthy($input['kind'] ?? null)) {
            $data['kind'] = $input['kind'];
            $data['status'] = $input['kind'] === 'ADVANCE' ? 'ADVANCED' : 'TO_REIMBURSE';
        }
        if (Js::truthy($input['date'] ?? null)) {
            $data['date'] = BillingUtil::dateOf($input['date']);
        }
        if (Js::truthy($input['value'] ?? null)) {
            $data['value'] = $input['value'];
        }
        if (Js::truthy($input['description'] ?? null)) {
            $data['description'] = $input['description'];
        }
        foreach (['matterId', 'consultationId'] as $field) {
            if (array_key_exists($field, $input)) {
                $data[$field] = $input[$field];
            }
        }
        foreach (['clientId', 'responsibleId'] as $field) {
            if (Js::truthy($input[$field] ?? null)) {
                $data[$field] = $input[$field];
            }
        }
        // Prisma aceita `data` vazio e conta a linha; sem campos, o UPDATE não existe em SQL.
        Db::tx(function () use ($e, $id, $data) {
            $query = Expense::query()->where('id', $id)->whereNull('deletedAt')->where(self::unbilledExpense(...));
            $changed = $data === [] ? $query->count() : $query->update($data);
            if (! $changed) {
                throw Errors::conflict('EXPENSE_BILLED', 'Despesa já faturada não pode ser alterada. Cancele a fatura antes.');
            }
            $this->auditChange('expense.update', $e, Expense::query()->findOrFail($id));
        });

        return $this->getExpense($id);
    }

    public function deleteExpense(string $id): void
    {
        $e = Expense::query()->where($this->visibleOne($id))->first();
        if (! $e) {
            throw Errors::notFound('Despesa não encontrada.');
        }
        if (Js::truthy($e->billId) || $e->status === 'BILLED' || $e->status === 'REIMBURSED') {
            throw Errors::conflict('EXPENSE_BILLED', 'Despesa faturada não pode ser excluída. Cancele a fatura antes.');
        }
        $removed = Expense::query()->where('id', $id)->whereNull('deletedAt')->where(self::unbilledExpense(...))->update(['deletedAt' => Carbon::now()]);
        if (! $removed) {
            throw Errors::conflict('EXPENSE_BILLED', 'Despesa faturada não pode ser excluída. Cancele a fatura antes.');
        }
        $this->audit->log(['action' => 'expense.delete', 'entity' => 'Expense', 'entityId' => $id, 'before' => ['description' => $e->description, 'value' => $e->value]]);
    }

    /** @param list<UploadFile> $files */
    public function addAttachments(string $id, array $files): array
    {
        $e = Expense::query()->where($this->visibleOne($id))->first();
        if (! $e) {
            throw Errors::notFound('Despesa não encontrada.');
        }
        if ($files === []) {
            throw Errors::field('files', 'Selecione ao menos um arquivo');
        }
        $keys = $this->storeAttachments($files);
        try {
            Db::tx(function () use ($id, $keys, $files) {
                // Acrescenta à lista atual no banco: dois envios ao mesmo tempo não perdem anexo um do outro.
                $updated = Db::app()->update(
                    'UPDATE "Expense" SET "attachmentKeys" = array_cat("attachmentKeys", ?::text[]) WHERE id = ? AND "tenantId" = ? AND "deletedAt" IS NULL',
                    [Db::arrayParam($keys), $id, Ctx::tenantId()],
                );
                if (! $updated) {
                    throw Errors::notFound('Despesa não encontrada.');
                }
                $this->audit->log(['action' => 'expense.attachments', 'entity' => 'Expense', 'entityId' => $id, 'after' => ['files' => array_map(static fn (UploadFile $f) => ['name' => Files::fixFileName($f->originalname), 'size' => $f->size], $files)]], 'pgsql');
            });
        } catch (Throwable $error) {
            $this->discardAttachments($keys, $files);
            throw $error;
        }

        return $this->getExpense($id);
    }

    /**
     * Despesa e posição do anexo, achado pela identidade ou, nos apps antigos, pela posição, que muda quando outra pessoa
     * exclui um da lista.
     *
     * @return array{0: Expense, 1: int}
     */
    private function attachment(string $id, string|int $ref): array
    {
        $e = Expense::query()->where($this->visibleOne($id))->first();
        foreach ($e->attachmentKeys ?? [] as $index => $key) {
            if (Js::truthy($key) && (is_int($ref) ? $index === $ref : EntriesService::attachmentId($key) === $ref)) {
                return [$e, $index];
            }
        }
        throw Errors::notFound('Anexo não encontrado.');
    }

    /**
     * Anexo para abrir, baixar ou editar: a identidade lida antes de uma gravação do editor leva ao arquivo gravado.
     *
     * @return array{0: Expense, 1: int}
     */
    private function currentAttachment(string $id, string|int $ref): array
    {
        return $this->attachment($id, is_int($ref) ? $ref : BillingUtil::latestAttachmentId(Ctx::tenantId(), $ref));
    }

    /** `$expectedId`: o anexo que a pessoa viu na posição; se a lista mudou desde então, a remoção é recusada (§10.7). */
    public function removeAttachment(string $id, string|int $ref, ?string $expectedId = null): array
    {
        [$e, $index] = $this->attachment($id, $ref);
        $key = $e->attachmentKeys[$index];
        $changed = Errors::conflict('ATTACHMENTS_CHANGED', 'Os anexos foram alterados. Atualize a lista e tente novamente.');
        if (Js::truthy($expectedId) && ! hash_equals(EntriesService::attachmentId($key), (string) $expectedId)) {
            throw $changed;
        }
        // Grava só se a lista ainda é a lida: não sobrescreve um envio ou uma exclusão concorrente.
        $remaining = array_values(array_filter($e->attachmentKeys, static fn ($k, $i) => $i !== $index, ARRAY_FILTER_USE_BOTH));
        $size = $this->storage->size($key);
        Db::tx(function () use ($e, $key, $remaining, $size, $changed) {
            $updated = Db::app()->update(
                'UPDATE "Expense" SET "attachmentKeys" = ?::text[] WHERE id = ? AND "tenantId" = ? AND "attachmentKeys" = ?::text[]',
                [Db::arrayParam($remaining), $e->id, Ctx::tenantId(), Db::arrayParam($e->attachmentKeys)],
            );
            if (! $updated) {
                throw $changed;
            }
            $this->audit->log(['action' => 'expense.attachment.remove', 'entity' => 'Expense', 'entityId' => $e->id, 'before' => ['id' => EntriesService::attachmentId($key), 'name' => BillingUtil::attachmentName($key), 'sizeBytes' => $size]], 'pgsql');
        });
        try {
            if (Js::truthy($size)) {
                $this->limits->addStorage(-$size);
            }
            $this->storage->remove($key);
        } catch (Throwable) {
            // objeto já ausente
        }

        return $this->getExpense($id);
    }

    /**
     * Anexo que o editor de .docx (DocEditor) abre. Quem vê a despesa pode editar, como no envio.
     *
     * @return array{key: string, name: string, canEdit: bool}
     */
    public function editorFile(string $id, string|int $ref): array
    {
        [$e, $index] = $this->currentAttachment($id, $ref);
        $key = $e->attachmentKeys[$index];

        return ['key' => $key, 'name' => BillingUtil::attachmentName($key), 'canEdit' => true];
    }

    /**
     * Grava por cima do anexo `$key` o .docx salvo no editor: chave nova com o mesmo nome, trocada na lista só se a chave
     * antiga ainda está nela, e a antiga apagada depois. Devolve a chave nova.
     */
    public function replaceAttachmentFromEditor(string $id, string $key, string $bytes): string
    {
        $e = Expense::query()->where($this->visibleOne($id))->first();
        if (! $e) {
            throw Errors::notFound('Despesa não encontrada.');
        }
        $tenantId = Ctx::tenantId();
        $oldSize = (int) ($this->storage->size($key) ?? 0);
        $growth = strlen($bytes) - $oldSize;
        $this->limits->reserveStorage($growth);
        $newKey = $this->storage->key($tenantId, 'expenses').'/'.rawurlencode(Files::safeName(BillingUtil::attachmentName($key)));
        try {
            $this->storage->put($newKey, $bytes, Http::DOCX);
            Db::tx(function () use ($e, $key, $newKey, $tenantId, $oldSize, $bytes) {
                $updated = Db::app()->update(
                    'UPDATE "Expense" SET "attachmentKeys" = array_replace("attachmentKeys", ?, ?) WHERE id = ? AND "tenantId" = ? AND ? = ANY("attachmentKeys")',
                    [$key, $newKey, $e->id, $tenantId, $key],
                );
                if (! $updated) {
                    throw Errors::conflict('ATTACHMENTS_CHANGED', 'O anexo foi alterado ou excluído enquanto era editado.');
                }
                $this->audit->log(['action' => 'expense.attachment.replace', 'entity' => 'Expense', 'entityId' => $e->id, 'before' => ['name' => BillingUtil::attachmentName($key), 'sizeBytes' => $oldSize], 'after' => ['name' => BillingUtil::attachmentName($newKey), 'sizeBytes' => strlen($bytes)]], 'pgsql');
            });
        } catch (Throwable $error) {
            try {
                $this->storage->remove($newKey);
            } catch (Throwable) {
            }
            if ($growth > 0) {
                $this->limits->addStorage(-$growth);
            }
            throw $error;
        }
        BillingUtil::rememberAttachmentReplaced($tenantId, EntriesService::attachmentId($key), EntriesService::attachmentId($newKey));
        if ($growth < 0) {
            $this->limits->addStorage($growth);
        }
        try {
            $this->storage->remove($key);
        } catch (Throwable $error) {
            Log::error('Não foi possível apagar o arquivo anterior de um anexo de despesa editado.', ['exception' => $error]);
        }

        return $newKey;
    }

    public function downloadAttachment(string $id, string|int $ref): Response
    {
        [$e, $index] = $this->currentAttachment($id, $ref);
        $key = $e->attachmentKeys[$index];
        try {
            $file = $this->storage->get($key);
        } catch (Throwable) {
            throw Errors::notFound('Anexo não encontrado no armazenamento.');
        }

        return Files::streamDownload($file, BillingUtil::attachmentName($key));
    }

    // ------------------------------------------------------------------ KPIs

    /** @param iterable<Honorary> $honoraries */
    private static function sumCents(iterable $honoraries): int
    {
        $total = 0;
        foreach ($honoraries as $h) {
            $total += Money::toCents($h->value);
        }

        return $total;
    }

    /**
     * Líquido, em centavos, dos honorários a faturar: a mesma retenção da fatura (BillsService), calculada por cliente,
     * porque o Simples Nacional do cliente e o mínimo de cada imposto valem para a fatura de cada um.
     *
     * @param  Collection<int, Honorary>  $honoraries  com `clientId` e `value`
     */
    public static function toBillNetCents(Collection $honoraries): int
    {
        if ($honoraries->isEmpty()) {
            return 0;
        }
        $s = OfficeBillingSettings::query()->first();
        $rules = is_array($s?->taxes) && array_is_list($s->taxes) ? $s->taxes : ($s ? [] : Money::DEFAULT_TAX_RULES);
        $byClient = $honoraries->groupBy('clientId');
        $simples = Contact::query()->whereIn('id', $byClient->keys())->where('simplesNacional', true)->pluck('id')->flip();
        $net = 0;
        foreach ($byClient as $clientId => $rows) {
            $cents = self::sumCents($rows);
            $net += $cents - Money::computeRetentions($cents, $rules, (bool) $s?->simplesNacional || $simples->has($clientId))['totalRetainedCents'];
        }

        return $net;
    }

    /** Baixa dos honorários da fatura paga, à mão ou pelo provedor: cada um recebe a sua parte do líquido, e a soma é exata. */
    public static function receiveHonoraries(string $tenantId, string $billId, mixed $taxes): void
    {
        $values = Honorary::query()->where('tenantId', $tenantId)->where('billId', $billId)->orderBy('id')->pluck('value', 'id');
        foreach (BillingUtil::netShares($values->map(static fn ($value) => Money::toCents($value))->all(), $taxes) as $id => $cents) {
            Honorary::query()->where('id', $id)->where('tenantId', $tenantId)->update(['status' => 'RECEIVED', 'receivedValue' => Money::fromCents($cents)]);
        }
    }

    /**
     * Líquido, em centavos, dos honorários faturados ou recebidos: a parte de cada um no líquido da sua fatura, antes e
     * depois do pagamento.
     *
     * @param  Collection<int, Honorary>  $honoraries  com `id`, `billId`, `value` e `receivedValue`
     */
    public static function billedNetCents(Collection $honoraries): int
    {
        $billIds = $honoraries->pluck('billId')->filter(Js::truthy(...))->unique()->values()->all();
        $shares = [];
        if ($billIds !== []) {
            $taxes = Bill::query()->whereIn('id', $billIds)->get(['id', 'taxes'])->keyBy('id');
            // A fatura inteira, mesmo com a lista filtrada: a divisão da sobra depende de todos os honorários dela.
            $rows = Honorary::query()->whereIn('billId', $billIds)->whereNull('deletedAt')->orderBy('id')->get(['id', 'billId', 'value'])->groupBy('billId');
            foreach ($rows as $billId => $items) {
                $shares += BillingUtil::netShares($items->mapWithKeys(static fn (Honorary $h) => [$h->id => Money::toCents($h->value)])->all(), $taxes->get($billId)?->taxes);
            }
        }
        $net = 0;
        foreach ($honoraries as $h) {
            $net += $shares[$h->id] ?? Money::toCents($h->receivedValue ?? $h->value);
        }

        return $net;
    }

    public function summary(array $q): array
    {
        $member = Ctx::member();
        $where = static function ($w) use ($q, $member) {
            $w->whereNull('deletedAt')->where(ActivityUtils::visibleBillingWhere($member));
            foreach (['clientId', 'matterId', 'consultationId'] as $field) {
                if (Js::truthy($q[$field] ?? null)) {
                    $w->where($field, $q[$field]);
                }
            }
        };
        $hons = Honorary::query()->where($where)->get(['id', 'status', 'value', 'receivedValue', 'clientId', 'billId']);
        $exps = Expense::query()->where($where)->get(['kind', 'status', 'value']);
        $gross = self::sumCents($hons);
        $open = $hons->where('status', 'TO_BILL');
        $toBill = self::sumCents($open);
        $toBillNet = self::toBillNetCents($open);
        $billedReceived = self::billedNetCents($hons->whereIn('status', ['BILLED', 'RECEIVED']));
        $reimbursed = 0;
        $toReimburse = 0;
        $advanced = 0;
        $used = 0;
        foreach ($exps as $e) {
            $v = Money::toCents($e->value);
            if ($e->kind === 'ADVANCE') {
                $advanced += $v;
            } else {
                $used += $v;
                if ($e->status === 'REIMBURSED') {
                    $reimbursed += $v;
                } else {
                    $toReimburse += $v;
                }
            }
        }

        return [
            'honoraries' => ['count' => $hons->count(), 'gross' => Money::fromCents($gross), 'billedReceivedNet' => Money::fromCents($billedReceived), 'toBillNet' => Money::fromCents($toBillNet), 'toBillGross' => Money::fromCents($toBill)],
            'expenses' => ['count' => $exps->filter(static fn ($e) => $e->kind !== 'ADVANCE')->count(), 'reimbursed' => Money::fromCents($reimbursed), 'toReimburse' => Money::fromCents($toReimburse)],
            'advances' => ['count' => $exps->filter(static fn ($e) => $e->kind === 'ADVANCE')->count(), 'advanced' => Money::fromCents($advanced), 'used' => Money::fromCents($used), 'balance' => Money::fromCents($advanced - $used)],
        ];
    }
}
