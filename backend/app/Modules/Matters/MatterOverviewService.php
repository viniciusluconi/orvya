<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Reports;
use App\Models\Activity;
use App\Models\AuditLog;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Expense;
use App\Models\Honorary;
use App\Models\Movement;
use App\Models\Tenant;
use App\Modules\Activities\ActivityUtils;
use Illuminate\Support\Carbon;

/** Resumo do processo (cards do detalhe), relatórios PDF e exportações XLSX. */
class MatterOverviewService
{
    private const BANNER_SNOOZE_MS = 7 * 86400000;

    public function __construct(
        private MattersService $matters,
        private DemandsService $demands,
    ) {}

    private static function instLabel(?string $instance): string
    {
        return Js::truthy($instance) ? (Enums::INSTANCE_LABEL[$instance] ?? $instance) : '';
    }

    private function officeName(string $tenantId): ?string
    {
        return Tenant::admin()->where('id', $tenantId)->value('name');
    }

    /** Tudo o que os cards do Resumo precisam, agregado do banco em uma chamada. */
    public function overview(string $id): array
    {
        $matter = $this->matters->get($id);
        $member = Ctx::member();
        // Registros ficam só na aba Atividades: não entram nos contadores nem nas listas do Resumo.
        $activityWhere = static fn ($q) => $q->where('matterId', $id)->whereNull('deletedAt')->where('type', '!=', 'RECORD')->where(ActivityUtils::visibleActivityWhere($member));
        $canBill = Permissions::can($member, 'honoraries.access') && FeatureAccess::enabled('billing', Ctx::tenantId());
        // Mesmas regras das listas: documento ou lançamento ligado a atendimento oculto também fica fora do Resumo.
        $docWhere = static fn ($q) => $q->where('matterId', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere($member));
        $billingWhere = static fn ($q) => $q->where('matterId', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleBillingWhere($member));

        // Publicações vinculadas ficam na aba Publicações: fora dos andamentos e do contador deles.
        $movements = Movement::query()->where('matterId', $id)->where('source', '!=', 'PUBLICATION')->orderByDesc('occurredAt')->orderByDesc('createdAt')->limit(5)->get();
        $movementCount = Movement::query()->where('matterId', $id)->where('source', '!=', 'PUBLICATION')->count();
        $publicationCount = Movement::query()->where('matterId', $id)->where('source', 'PUBLICATION')->count();
        $instances = $this->matters->listInstances($id);
        $demandList = $this->demands->list($id);
        $acts = Activity::query()->where($activityWhere)->where('status', 'OPEN')->whereNotNull('dueDate')
            ->orderBy('dueDate')->orderBy('startAt')->orderBy('id')->limit(5)->with('responsibleTeam:id,name')->get();
        $timedActs = Activity::query()->where($activityWhere)->where('status', 'OPEN')->whereNull('dueDate')
            ->orderByRaw('"startAt" ASC NULLS LAST')->orderBy('id')->limit(5)->with('responsibleTeam:id,name')->get();
        $openCount = Activity::query()->where($activityWhere)->where('status', 'OPEN')->count();
        $doneCount = Activity::query()->where($activityWhere)->where('status', 'DONE')->count();
        $overdueCount = Activity::query()->where($activityWhere)->where('status', 'OPEN')->where('dueDate', '<', ActivityUtils::pureDate(ActivityUtils::spToday()))->count();
        $canceledCount = Activity::query()->where($activityWhere)->where('status', 'CANCELED')->count();
        $docs = Document::query()->where($docWhere)->orderByDesc('createdAt')->limit(5)->get(['id', 'kind', 'description', 'fileName', 'url', 'mimeType', 'createdAt']);
        $docCount = Document::query()->where($docWhere)->count();
        $cons = Consultation::query()->where('matterId', $id)->whereNull('deletedAt')->orderByDesc('updatedAt')->limit(5)->get(['id', 'subject', 'status', 'lastNoteAt', 'createdAt']);
        $consCount = Consultation::query()->where('matterId', $id)->whereNull('deletedAt')->count();
        $hons = $canBill ? Honorary::query()->where($billingWhere)->orderByDesc('createdAt')->get() : collect();
        $exps = $canBill ? Expense::query()->where($billingWhere)->orderByDesc('date')->get() : collect();

        $when = static function (Activity $a) {
            $at = $a->startAt ?? $a->dueDate;

            return $at ? (int) $at->getPreciseTimestamp(3) : INF;
        };
        $next = [...$acts, ...$timedActs];
        usort($next, static fn ($a, $b) => $when($a) <=> $when($b));
        $next = array_slice($next, 0, 5);
        $names = $this->matters->userNames([...array_map(static fn ($a) => $a->responsibleId, $next), ...$movements->pluck('responsibleId')->all()]);

        $billedH = static fn ($h) => Js::truthy($h->billId) || $h->status !== 'TO_BILL';
        $reimbursed = static fn ($e) => Js::truthy($e->billId) || $e->status !== 'TO_REIMBURSE';
        $sum = static fn (iterable $rows) => MattersUtil::fixed2(MattersUtil::round2(array_reduce([...$rows], static fn ($a, $r) => $a + MattersUtil::num($r->value), 0)));

        $showBanner = $hons->isEmpty();
        if ($showBanner && $matter['honoraryBannerDismissed']) {
            $last = AuditLog::admin()->where('tenantId', Ctx::tenantId())->where('action', 'matter.honorary_banner.dismiss')->where('entity', 'Matter')->where('entityId', $id)
                ->orderByDesc('createdAt')->first(['createdAt']);
            $showBanner = ! $last || $last->createdAt->copy()->addMilliseconds(self::BANNER_SNOOZE_MS)->lt(Carbon::now());
        }

        return [
            'matter' => $matter,
            'honoraryBanner' => $canBill && $showBanner,
            'movements' => [
                'total' => $movementCount,
                'items' => $this->matters->withLinkedHearings($id, $movements->map(static fn (Movement $m) => $m->toArray() + ['responsibleName' => Js::truthy($m->responsibleId) ? ($names[$m->responsibleId] ?? null) : null, 'courtDocuments' => CourtDocuments::supports($m), 'eventNumber' => AutomaticMovements::eventNumberOf($m)])->all()),
            ],
            'publications' => ['total' => $publicationCount],
            'instances' => $instances,
            'demands' => ['count' => count($demandList['items']), 'totals' => $demandList['totals'], 'items' => array_slice($demandList['items'], 0, 10), 'lastCorrectedAt' => $demandList['lastCorrectedAt']],
            'attachments' => ['parent' => $matter['parentMatter'], 'children' => $matter['attached']],
            'nextActivities' => [
                'open' => $openCount,
                'done' => $doneCount,
                'overdue' => $overdueCount,
                'canceled' => $canceledCount,
                'items' => array_map(static fn (Activity $a) => [
                    'id' => $a->id, 'type' => $a->type, 'title' => $a->title, 'dueDate' => $a->dueDate, 'startAt' => $a->startAt, 'allDay' => $a->allDay, 'status' => $a->status, 'priority' => $a->priority,
                    'responsibleId' => $a->responsibleId, 'responsibleTeamId' => $a->responsibleTeamId,
                    'responsibleName' => $a->responsibleTeam ? "Equipe {$a->responsibleTeam->name}" : (Js::truthy($a->responsibleId) ? ($names[$a->responsibleId] ?? null) : null),
                ], $next),
            ],
            'documents' => ['total' => $docCount, 'items' => $docs->toArray()],
            'consultations' => ['total' => $consCount, 'items' => $cons->toArray()],
            'honoraries' => $canBill ? [
                'billed' => $sum($hons->filter($billedH)),
                'toBill' => $sum($hons->reject($billedH)),
                'total' => $sum($hons),
                'count' => $hons->count(),
                'items' => $hons->take(5)->map(static fn (Honorary $h) => ['id' => $h->id, 'kind' => $h->kind, 'description' => $h->description, 'value' => $h->value, 'successPct' => $h->successPct, 'dueDate' => $h->dueDate, 'status' => $h->status])->values()->all(),
            ] : null,
            'expenses' => $canBill ? [
                'reimbursed' => $sum($exps->filter($reimbursed)),
                'toReimburse' => $sum($exps->reject($reimbursed)),
                'total' => $sum($exps),
                'count' => $exps->count(),
                'items' => $exps->take(5)->map(static fn (Expense $e) => ['id' => $e->id, 'description' => $e->description, 'value' => $e->value, 'date' => $e->date, 'status' => $e->status])->values()->all(),
            ] : null,
        ];
    }

    /** @return list<array{0: string, 1: ?string}> */
    private function fieldsOf(array $m): array
    {
        $base = [
            ['Tipo', Enums::MATTER_TYPE_LABEL[$m['type']]],
            ['Status', Enums::MATTER_STATUS_LABEL[$m['status']].(Js::truthy($m['instance']) ? ' '.self::instLabel($m['instance']) : '')],
            ['Clientes', implode(', ', $m['clientNames'])],
            ['Ficha', $m['recordNumber']],
            ['Responsável', $m['responsibleName']],
            ['Criado por', $m['createdByName']],
            ['Acesso', Enums::VISIBILITY_LABEL[$m['visibility']]],
        ];
        if ($m['type'] === 'LAWSUIT') {
            $court = Matters::formatMatterCourt($m);
            array_push($base,
                ['Número', Js::truthy($m['cnjNumber']) ? Validators::formatCnj($m['cnjNumber']) : null],
                ['Tribunal', $m['court'] ? $m['court']['code'] : null],
                ['Juízo', $court !== '' ? $court : null],
                ['Classe', $m['actionType']],
                ['Assunto', $m['subject']],
                ['Valor da causa', $m['claimValue'] !== null ? Reports::fmtMoney($m['claimValue']) : null],
                ['Valor da condenação', $m['convictionValue'] !== null ? Reports::fmtMoney($m['convictionValue']) : null],
                ['Distribuído em', Reports::fmtDate($m['distributedAt'])],
            );
        } else {
            $base[] = ['Descrição', $m['subject']];
        }
        array_push($base, ['Observações', $m['notes']], ['Criado em', Reports::fmtDate($m['createdAt'])]);

        return $base;
    }

    /** Relatório PDF do processo (⋮ › Imprimir relatório). @return array{buf: string, name: string} */
    public function report(string $id): array
    {
        $ov = $this->overview($id);
        $m = $ov['matter'];
        $demandRows = array_map(static fn ($d) => [$d['subject'], Reports::fmtMoney($d['originalValue']), Reports::fmtMoney($d['correctedValue'] ?? $d['originalValue']), Reports::fmtMoney($d['provisionValue'])], $ov['demands']['items']);
        if ($ov['demands']['count']) {
            $demandRows[] = ['Total', Reports::fmtMoney($ov['demands']['totals']['original']), Reports::fmtMoney($ov['demands']['totals']['corrected']), Reports::fmtMoney($ov['demands']['totals']['provision'])];
        }
        $blocks = [
            ['kind' => 'fields', 'items' => $this->fieldsOf($m)],
            ['kind' => 'heading', 'text' => 'Partes'],
            ['kind' => 'table', 'columns' => [['header' => 'Qualificação', 'width' => 2], ['header' => 'Nome', 'width' => 4], ['header' => 'Cliente', 'width' => 2]], 'rows' => array_map(static fn ($p) => [$p['roleName'] ?? '—', $p['contactName'], $p['isMainClient'] ? 'Cliente principal' : ($p['isClient'] ? 'Cliente' : '')], $m['parties'])],
            ['kind' => 'heading', 'text' => 'Últimos andamentos'],
            ['kind' => 'table', 'columns' => [['header' => 'Data', 'width' => 2], ['header' => 'Descrição', 'width' => 7]], 'rows' => array_map(static fn ($mv) => [Reports::fmtDateTime($mv['occurredAt']), Reports::htmlToText($mv['contentHtml'])], $ov['movements']['items'])],
            ['kind' => 'heading', 'text' => 'Valores'],
            ['kind' => 'table', 'columns' => [['header' => 'Matéria', 'width' => 4], ['header' => 'Val. original', 'width' => 2, 'align' => 'right'], ['header' => 'Val. corrigido', 'width' => 2, 'align' => 'right'], ['header' => 'Provisão', 'width' => 2, 'align' => 'right']], 'rows' => $demandRows],
            ['kind' => 'heading', 'text' => 'Próximas atividades'],
            ['kind' => 'table', 'columns' => [['header' => 'Data', 'width' => 2], ['header' => 'Atividade', 'width' => 5], ['header' => 'Responsável', 'width' => 3]], 'rows' => array_map(static fn ($a) => [$a['dueDate'] ? Reports::fmtDate($a['dueDate']) : Reports::fmtDateTime($a['startAt']), $a['title'], $a['responsibleName'] ?? ''], $ov['nextActivities']['items'])],
        ];
        if ($ov['honoraries'] && $ov['expenses']) {
            array_push($blocks,
                ['kind' => 'heading', 'text' => 'Faturamento'],
                ['kind' => 'fields', 'items' => [
                    ['Honorários (faturado / a faturar / total)', Reports::fmtMoney($ov['honoraries']['billed']).' / '.Reports::fmtMoney($ov['honoraries']['toBill']).' / '.Reports::fmtMoney($ov['honoraries']['total'])],
                    ['Despesas (reembolsado / a reembolsar / total)', Reports::fmtMoney($ov['expenses']['reimbursed']).' / '.Reports::fmtMoney($ov['expenses']['toReimburse']).' / '.Reports::fmtMoney($ov['expenses']['total'])],
                ]],
            );
        }
        $buf = Reports::buildPdf(['title' => $m['title'], 'subtitle' => Enums::MATTER_TYPE_LABEL[$m['type']], 'office' => $this->officeName(Ctx::tenantId()), 'blocks' => Reports::recordBlocks($blocks)]);

        return ['buf' => $buf, 'name' => 'processo-'.MattersUtil::fileSlug($m['title']).'.pdf'];
    }

    /** Impressões da lista (Ficha | Lista de processos | Resumo). @return array{buf: string, name: string} */
    public function print(string $kind, array $filters, ?string $sort = null): array
    {
        // O relatório sai pela distribuição, da mais antiga para a mais nova (sem data no fim), qualquer que seja a ordem da
        // lista (17/12/2026, pedido do dono); ficha e resumo seguem a ordem da lista.
        $order = in_array($kind, ['FICHA', 'RESUMO'], true) ? $sort : 'distributedAt:asc';
        $items = $this->matters->listAll($filters, $order, $kind === 'FICHA' ? 200 : 2000);
        $names = $this->matters->userNames(array_column($items, 'responsibleId'));
        $blocks = [];
        if ($kind === 'FICHA') {
            $title = 'Ficha de processos';
            foreach ($items as $idx => $it) {
                $m = $this->matters->get($it['id']);
                if ($idx > 0) {
                    $blocks[] = ['kind' => 'pageBreak'];
                }
                array_push($blocks, ['kind' => 'heading', 'text' => $m['title']], ['kind' => 'fields', 'items' => $this->fieldsOf($m)]);
                if ($m['parties'] !== []) {
                    $blocks[] = ['kind' => 'table', 'columns' => [['header' => 'Qualificação', 'width' => 2], ['header' => 'Nome', 'width' => 5]], 'rows' => array_map(static fn ($p) => [$p['roleName'] ?? '—', $p['contactName']], $m['parties'])];
                }
            }
        } elseif ($kind === 'RESUMO') {
            $title = 'Resumo de processos';
            $count = static function (callable $f) use ($items) {
                $map = [];
                foreach ($items as $item) {
                    $key = $f($item);
                    $map[$key] = ($map[$key] ?? 0) + 1;
                }
                $entries = [];
                foreach ($map as $key => $value) {
                    $entries[] = [(string) $key, $value];
                }
                usort($entries, static fn ($a, $b) => $b[1] <=> $a[1]);

                return array_map(static fn ($e) => [$e[0], (string) $e[1]], $entries);
            };
            array_push($blocks,
                ['kind' => 'fields', 'items' => [['Total', (string) count($items)]]],
                ['kind' => 'heading', 'text' => 'Por tipo e status'],
                ['kind' => 'table', 'columns' => [['header' => 'Tipo / status', 'width' => 5], ['header' => 'Quantidade', 'width' => 2, 'align' => 'right']], 'rows' => $count(static fn ($i) => Enums::MATTER_TYPE_LABEL[$i['type']].' — '.Enums::MATTER_STATUS_LABEL[$i['status']])],
                ['kind' => 'heading', 'text' => 'Por responsável'],
                ['kind' => 'table', 'columns' => [['header' => 'Responsável', 'width' => 5], ['header' => 'Quantidade', 'width' => 2, 'align' => 'right']], 'rows' => $count(static fn ($i) => $names[$i['responsibleId']] ?? '—')],
                ['kind' => 'heading', 'text' => 'Por instância'],
                ['kind' => 'table', 'columns' => [['header' => 'Instância', 'width' => 5], ['header' => 'Quantidade', 'width' => 2, 'align' => 'right']], 'rows' => $count(static fn ($i) => self::instLabel($i['instance']) !== '' ? self::instLabel($i['instance']) : 'Extrajudicial (sem instância)')],
            );
        } else {
            $title = 'Relatório de processos';
            foreach ($items as $i) {
                // Sem situação, instância, clientes, último andamento e data de cadastro; com o valor da causa (17/12/2026, pedido
                // do dono).
                $blocks[] = ['kind' => 'record', 'items' => [
                    ['Processo', $i['title']], ['Ficha', $i['recordNumber']], ['Número', Js::truthy($i['cnjNumber']) ? Validators::formatCnj($i['cnjNumber']) : null],
                    ['Tipo', Enums::MATTER_TYPE_LABEL[$i['type']]], ['Classe', $i['actionType']], ['Juízo', $i['forum']],
                    ['Valor da causa', $i['claimValue'] !== null ? Reports::fmtMoney($i['claimValue']) : null],
                    ['Responsável', $names[$i['responsibleId']] ?? null], ['Distribuído em', Reports::fmtDate($i['distributedAt'])],
                ]];
            }
        }
        $buf = Reports::buildPdf(['title' => $title, 'subtitle' => count($items).' registro(s)', 'office' => $this->officeName(Ctx::tenantId()), 'blocks' => Reports::recordBlocks($blocks)]);

        return ['buf' => $buf, 'name' => strtolower($kind).'-processos.pdf'];
    }

    public function exportXlsx(array $filters, ?string $sort = null): string
    {
        $items = $this->matters->listAll($filters, $sort);
        $names = $this->matters->userNames(array_column($items, 'responsibleId'));

        return Reports::buildXlsx('Processos', [
            ['header' => 'Título', 'key' => 'title', 'width' => 40],
            ['header' => 'Tipo', 'key' => 'type', 'width' => 10],
            ['header' => 'Status', 'key' => 'status', 'width' => 12],
            ['header' => 'Instância', 'key' => 'instance', 'width' => 12],
            ['header' => 'Número', 'key' => 'cnj', 'width' => 28],
            ['header' => 'Clientes', 'key' => 'clients', 'width' => 36],
            ['header' => 'Ficha', 'key' => 'recordNumber', 'width' => 12],
            ['header' => 'Classe', 'key' => 'actionType', 'width' => 28],
            ['header' => 'Juízo', 'key' => 'forum', 'width' => 28],
            ['header' => 'Responsável', 'key' => 'responsible', 'width' => 24],
            ['header' => 'Último andamento', 'key' => 'lastMovementAt', 'type' => 'datetime', 'width' => 20],
            ['header' => 'Distribuído em', 'key' => 'distributedAt', 'type' => 'date', 'width' => 14],
            ['header' => 'Importante', 'key' => 'important', 'width' => 12],
            ['header' => 'Vinculado ao tribunal', 'key' => 'monitored', 'width' => 18],
            ['header' => 'Criado em', 'key' => 'createdAt', 'type' => 'datetime', 'width' => 18],
        ], array_map(static fn ($i) => [
            'title' => $i['title'],
            'type' => Enums::MATTER_TYPE_LABEL[$i['type']],
            'status' => Enums::MATTER_STATUS_LABEL[$i['status']],
            'instance' => self::instLabel($i['instance']),
            'cnj' => Js::truthy($i['cnjNumber']) ? Validators::formatCnj($i['cnjNumber']) : '',
            'clients' => implode(', ', $i['clientNames']),
            'recordNumber' => $i['recordNumber'],
            'actionType' => $i['actionType'] ?? '',
            'forum' => $i['forum'] ?? '',
            'responsible' => $names[$i['responsibleId']] ?? '',
            'lastMovementAt' => $i['lastMovementAt'],
            'distributedAt' => $i['distributedAt'],
            'important' => $i['isImportant'] ? 'Sim' : 'Não',
            'monitored' => $i['isMonitored'] ? 'Sim' : 'Não',
            'createdAt' => $i['createdAt'],
        ], $items));
    }

    /** @return array{buf: string, name: string} */
    public function exportParties(string $id): array
    {
        $m = $this->matters->get($id);
        $contacts = Contact::query()->whereIn('id', array_column($m['parties'], 'contactId'))->get(['id', 'documents', 'emails', 'phones'])->keyBy('id');
        $first = static function (mixed $value) {
            if (! is_array($value) || $value === [] || ! array_is_list($value)) {
                return '';
            }
            $head = $value[0];

            // Contatos guardam e-mail em `address` (o original lia só `email`, e a coluna saía vazia; corrigido, §10.7).
            return is_string($head) ? $head : ($head['value'] ?? $head['number'] ?? $head['address'] ?? $head['email'] ?? '');
        };
        $buf = Reports::buildXlsx('Partes', [
            ['header' => 'Qualificação', 'key' => 'role', 'width' => 18],
            ['header' => 'Nome', 'key' => 'name', 'width' => 36],
            ['header' => 'Cliente', 'key' => 'client', 'width' => 18],
            ['header' => 'CPF/CNPJ', 'key' => 'doc', 'width' => 20],
            ['header' => 'E-mail', 'key' => 'email', 'width' => 28],
            ['header' => 'Telefone', 'key' => 'phone', 'width' => 18],
        ], array_map(static function ($p) use ($contacts, $first) {
            $contact = $contacts->get($p['contactId']);
            $docs = is_array($contact?->documents) ? $contact->documents : [];

            return ['role' => $p['roleName'] ?? '', 'name' => $p['contactName'], 'client' => $p['isMainClient'] ? 'Cliente principal' : ($p['isClient'] ? 'Cliente' : ''), 'doc' => $docs['cpf'] ?? $docs['cnpj'] ?? $docs['cpfCnpj'] ?? '', 'email' => $first($contact?->emails), 'phone' => $first($contact?->phones)];
        }, $m['parties']));

        return ['buf' => $buf, 'name' => 'partes-'.MattersUtil::fileSlug($m['title']).'.xlsx'];
    }
}
