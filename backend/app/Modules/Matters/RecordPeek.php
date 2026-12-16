<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\StakeholderRole;
use App\Modules\Activities\ActivityUtils;
use Illuminate\Database\Eloquent\Builder;

/**
 * Resumo da linha que se expande nas listas de Processos e Contatos: o essencial para decidir sem abrir a ficha, lido
 * só quando a linha abre. Poucas consultas, cada uma com limite: não substitui as abas da ficha.
 */
class RecordPeek
{
    /** Itens de cada bloco; o total vem junto para o "e mais N". */
    private const LIMIT = 5;

    public function __construct(private MatterAccess $access) {}

    /** Processo: próximos prazos e audiências em aberto, cobranças em aberto e partes. */
    public function matter(string $id): array
    {
        $this->access->getVisible($id);
        $member = Ctx::member();
        $acts = Activity::query()->where('matterId', $id)->whereNull('deletedAt')->whereIn('type', ['DEADLINE', 'HEARING'])->where('status', 'OPEN')
            ->where(ActivityUtils::visibleActivityWhere($member));
        $total = (clone $acts)->count();
        $items = $acts->orderByRaw('coalesce("dueDate", "startAt"::date) ASC NULLS LAST')->orderBy('startAt')->orderBy('id')->limit(self::LIMIT)
            ->get(['id', 'type', 'title', 'dueDate', 'startAt', 'allDay', 'responsibleId', 'responsibleTeamId']);
        $names = $this->access->userNames($items->pluck('responsibleId')->all());
        $today = ActivityUtils::pureDate(ActivityUtils::spToday());
        $parties = MatterParty::query()->where('matterId', $id)->with('contact:id,name,kind')->get(['id', 'contactId', 'roleId', 'isClient', 'isMainClient', 'pole']);
        $roleIds = $parties->pluck('roleId')->filter(Js::truthy(...))->unique()->values()->all();
        $roles = $roleIds !== [] ? StakeholderRole::query()->whereIn('id', $roleIds)->pluck('name', 'id') : collect();
        $sorted = $parties->sortBy([['isMainClient', 'desc'], ['isClient', 'desc'], [static fn ($p) => mb_strtolower($p->contact->name ?? ''), 'asc']])->values();

        return [
            'deadlines' => [
                'total' => $total,
                'items' => $items->map(static fn (Activity $a) => [
                    'id' => $a->id, 'type' => $a->type, 'title' => $a->title, 'dueDate' => $a->dueDate, 'startAt' => $a->startAt, 'allDay' => $a->allDay,
                    'overdue' => $a->dueDate !== null && $a->dueDate->lt($today),
                    'responsibleName' => Js::truthy($a->responsibleId) ? ($names[$a->responsibleId] ?? null) : null,
                ])->all(),
            ],
            'charges' => $this->openCharges(static fn ($q) => $q->where('matterId', $id)),
            'parties' => [
                'total' => $sorted->count(),
                'items' => $sorted->take(self::LIMIT * 2)->map(static fn (MatterParty $p) => [
                    'id' => $p->id, 'contactId' => $p->contactId, 'name' => $p->contact->name ?? '—', 'isClient' => $p->isClient,
                    'roleName' => Js::truthy($p->roleId) ? ($roles[$p->roleId] ?? null) : null,
                    'pole' => $p->pole ?? Matters::matterPartyPole(Js::truthy($p->roleId) ? ($roles[$p->roleId] ?? null) : null),
                ])->values()->all(),
            ],
        ];
    }

    /** Contato: processos em que é parte e atendimentos ativos (os que o usuário vê) e cobranças em aberto. */
    public function contact(string $id): array
    {
        if (! Contact::query()->where('id', $id)->whereNull('deletedAt')->exists()) {
            throw Errors::notFound('Contato não encontrado.');
        }
        $matters = Matter::query()->whereNull('deletedAt')->where($this->access->visibilityWhere())
            ->whereHas('parties', static fn ($p) => $p->where('contactId', $id));
        $total = (clone $matters)->count();
        $active = (clone $matters)->where('status', 'ACTIVE')->count();
        $items = $matters->orderByRaw("CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END")->orderByRaw('"lastMovementAt" DESC NULLS LAST')->orderByDesc('createdAt')->orderBy('id')
            ->limit(self::LIMIT)->get(['id', 'title', 'type', 'status', 'cnjNumber', 'recordNumber', 'lastMovementAt']);
        $consultations = Consultation::query()->whereNull('deletedAt')->where('status', 'ACTIVE')
            ->where(ActivityUtils::visibleConsultationWhere(Ctx::member()))->whereRaw('? = ANY("clientIds")', [$id]);
        $consultationTotal = (clone $consultations)->count();
        // Quem espera o escritório primeiro, depois quem espera o cliente, depois o registro mais recente.
        $consultationItems = $consultations->orderByRaw("CASE \"waitingOn\" WHEN 'OFFICE' THEN 0 WHEN 'CLIENT' THEN 1 ELSE 2 END")
            ->orderByRaw('"lastNoteAt" DESC NULLS LAST')->orderBy('id')->limit(self::LIMIT)
            ->get(['id', 'subject', 'waitingOn', 'waitingSince', 'lastNoteAt']);

        return [
            'matters' => [
                'total' => $total,
                'active' => $active,
                'items' => $items->map(static fn (Matter $m) => [
                    'id' => $m->id, 'title' => $m->title, 'type' => $m->type, 'status' => $m->status, 'cnjNumber' => $m->cnjNumber,
                    'recordNumber' => Matters::formatMatterRecordNumber($m->recordNumber), 'lastMovementAt' => $m->lastMovementAt,
                ])->all(),
            ],
            'consultations' => [
                'total' => $consultationTotal,
                'items' => $consultationItems->map(static fn (Consultation $c) => [
                    'id' => $c->id, 'subject' => $c->subject, 'waitingOn' => $c->waitingOn, 'waitingSince' => $c->waitingSince, 'lastNoteAt' => $c->lastNoteAt,
                ])->all(),
            ],
            'charges' => $this->openCharges(static fn ($q) => $q->where('counterpartId', $id)),
        ];
    }

    /**
     * Contas a receber em aberto (cobranças emitidas ou não), da mais antiga para a mais nova. Só para quem acessa o
     * financeiro; para os demais, `null` (a interface não mostra o bloco).
     *
     * @param  callable(Builder): mixed  $scope
     * @return array{total: int, value: string, overdue: array{total: int, value: string}, items: list<array<string, mixed>>}|null
     */
    private function openCharges(callable $scope): ?array
    {
        if (! Permissions::can(Ctx::member(), 'financial.access')) {
            return null;
        }
        $q = FinancialEntry::query()->whereNull('deletedAt')->where('direction', 'IN')->where('settled', false)
            ->where(static fn ($w) => $w->whereNull('chargeStatus')->orWhereNotIn('chargeStatus', ['CANCELED', 'REFUNDED']))
            ->where($scope);
        $total = (clone $q)->count();
        $sum = (string) ((clone $q)->sum('value') ?? '0');
        $today = ActivityUtils::pureDate(ActivityUtils::spToday());
        $overdue = (clone $q)->where('dueDate', '<', $today);
        $overdueCount = (clone $overdue)->count();
        $overdueSum = (string) ($overdue->sum('value') ?? '0');
        $items = $q->orderBy('dueDate')->orderBy('id')->limit(self::LIMIT)->get(['id', 'description', 'value', 'dueDate', 'chargeStatus', 'chargeUrl']);

        return [
            'total' => $total,
            'value' => MattersUtil::fixed2(MattersUtil::round2(MattersUtil::num($sum))),
            'overdue' => ['total' => $overdueCount, 'value' => MattersUtil::fixed2(MattersUtil::round2(MattersUtil::num($overdueSum)))],
            'items' => $items->map(static fn (FinancialEntry $e) => [
                'id' => $e->id, 'description' => $e->description, 'value' => $e->value, 'dueDate' => $e->dueDate,
                'overdue' => $e->dueDate->lt($today), 'chargeStatus' => $e->chargeStatus, 'chargeUrl' => $e->chargeUrl,
            ])->all(),
        ];
    }
}
