<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\Matter;
use App\Models\TeamMember;
use App\Modules\Tags\TagsService;
use Closure;
use Illuminate\Database\Eloquent\Builder;

/** Lista de processos: filtros, ordenação, consulta com as relações da listagem, busca paginada e exportação. */
class MatterList
{
    public function __construct(private MatterAccess $access) {}

    /** Filtros da lista (Closure para `->where`). */
    public function buildWhere(array $f): Closure
    {
        return function ($q) use ($f) {
            $q->whereNull('deletedAt')->where($this->access->visibilityWhere());
            if ($f['status'] !== 'ALL') {
                $q->where('status', $f['status']);
            }
            if ($f['type'] !== 'ALL') {
                $q->where('type', $f['type']);
            }
            if (Js::truthy($f['important'] ?? null)) {
                $q->where('isImportant', true);
            }
            if ($f['responsibleIds'] !== []) {
                $ids = $f['responsibleIds'];
                $q->where(static fn ($w) => $w->whereIn('responsibleId', $ids)
                    ->orWhereIn('responsibleTeamId', TeamMember::query()->whereIn('userId', $ids)->select('teamId')));
            }
            if (($f['unassigned'] ?? null) === true) {
                $q->whereNull('responsibleId');
            }
            if ($f['clientIds'] !== []) {
                $q->where(self::ofClients($f['clientIds']));
            }
            if (Js::truthy($f['teamId'] ?? null)) {
                $q->where('teamId', $f['teamId']);
            }
            TagsService::filter($q, $f['tagIds'] ?? []);
            if ($f['instances'] !== []) {
                $q->whereIn('instance', $f['instances']);
            }
            if ($f['monitorStatus'] !== []) {
                $q->where(static function ($or) use ($f) {
                    if (in_array('LINKED', $f['monitorStatus'], true)) {
                        $or->orWhere(static fn ($w) => $w->where('isMonitored', true)->where('monitorStatus', '!=', 'FAILED'));
                    }
                    if (in_array('UNLINKED', $f['monitorStatus'], true)) {
                        $or->orWhere('isMonitored', false);
                    }
                    if (in_array('FAILED', $f['monitorStatus'], true)) {
                        $or->orWhere('monitorStatus', 'FAILED');
                    }
                });
            }
            $lm = $f['lastMovement'] ?? null;
            if ($lm) {
                self::applyLastMovement($q, $lm);
            }
            $term = Js::trim((string) ($f['q'] ?? ''));
            if ($term !== '') {
                self::applyTerm($q, $term);
            }
        };
    }

    /**
     * Processos dos clientes: o contato é parte marcada como cliente ou, sem nenhuma parte marcada (processo importado
     * ou vindo da busca pela OAB), é parte nele. Com outro cliente marcado, não entra.
     *
     * @param  list<string>  $contactIds
     */
    public static function ofClients(array $contactIds): Closure
    {
        return static fn ($q) => $q->whereHas('parties', static fn ($p) => $p->where('isClient', true)->whereIn('contactId', $contactIds))
            ->orWhere(static fn ($o) => $o->whereHas('parties', static fn ($p) => $p->whereIn('contactId', $contactIds))
                ->whereDoesntHave('parties', static fn ($p) => $p->where('isClient', true)));
    }

    private static function applyLastMovement($q, array $lm): void
    {
        $from = Js::truthy($lm['from'] ?? null) ? $lm['from'] : null;
        $to = Js::truthy($lm['to'] ?? null) ? $lm['to'] : null;
        $instant = static function (string $field) use ($q, $from, $to) {
            if ($from) {
                $q->where($field, '>=', MattersUtil::dayStart($from));
            }
            if ($to) {
                $q->where($field, '<=', MattersUtil::dayEnd($to));
            }
            if (! $from && ! $to) {
                $q->whereNotNull($field);
            }
        };
        switch ($lm['kind']) {
            case 'LAST_MOVEMENT':
                $instant('lastMovementAt');
                break;
            case 'CREATED':
                if ($from || $to) {
                    $instant('createdAt');
                }
                break;
            case 'CLOSED':
                $instant('closedAt');
                break;
            case 'DISTRIBUTED':
                $q->whereNotNull('distributedAt');
                if ($from) {
                    $q->where('distributedAt', '>=', MattersUtil::pureDate($from));
                }
                if ($to) {
                    $q->where('distributedAt', '<=', MattersUtil::pureDate($to));
                }
                break;
            case 'NO_MOVEMENT':
                if ($from || $to) {
                    $q->whereDoesntHave('movements', static function ($m) use ($from, $to) {
                        if ($from) {
                            $m->where('occurredAt', '>=', MattersUtil::dayStart($from));
                        }
                        if ($to) {
                            $m->where('occurredAt', '<=', MattersUtil::dayEnd($to));
                        }
                    });
                } else {
                    $q->whereNull('lastMovementAt');
                }
                break;
        }
    }

    private static function applyTerm($q, string $term): void
    {
        $digits = Validators::onlyDigits($term);
        $recordNumber = Matters::parseMatterRecordNumber($term);
        $like = '%'.Db::likeEscape($term).'%';
        $q->where(static function ($or) use ($like, $digits, $recordNumber) {
            $or->whereRaw(Db::textLike('title'), [$like]);
            if ($recordNumber !== null) {
                $or->orWhere('recordNumber', $recordNumber);
            }
            if (strlen($digits) >= 4) {
                $or->orWhere('cnjNumber', 'like', "%$digits%");
            }
            $or->orWhereRaw(Db::textLike('actionType'), [$like])
                ->orWhereRaw(Db::textLike('courtDivision'), [$like])
                ->orWhereRaw(Db::textLike('courtBranch'), [$like])
                ->orWhereRaw(Db::textLike('courtForum'), [$like])
                ->orWhereRaw(Db::textLike('subject'), [$like])
                ->orWhereHas('folder', static fn ($f) => $f->whereRaw(Db::textLike('name'), [$like])->orWhereRaw(Db::textLike('number'), [$like]))
                ->orWhereHas('parties', static fn ($p) => $p->whereHas('contact', static fn ($c) => $c->whereRaw(Db::textLike('name'), [$like])));
        });
    }

    private function orderBy(Builder $query, ?string $sort): Builder
    {
        $parts = explode(':', $sort ?? 'lastMovementAt:desc');
        $dir = ($parts[1] ?? null) === 'asc' ? 'asc' : 'desc';
        $upper = strtoupper($dir);

        return match ($parts[0]) {
            'title' => $query->orderBy('title', $dir)->orderBy('id'),
            'createdAt' => $query->orderBy('createdAt', $dir)->orderBy('id'),
            'distributedAt' => $query->orderByRaw("\"distributedAt\" $upper NULLS LAST")->orderBy('id'),
            default => $query->orderByRaw("\"lastMovementAt\" $upper NULLS LAST")->orderByDesc('createdAt')->orderBy('id'),
        };
    }

    /** Pai e apensos da listagem seguem a visibilidade do membro, como em toDetail: o oculto não aparece nem pela contagem. */
    private function listQuery(Closure $where): Builder
    {
        $visible = $this->access->visibilityWhere();

        return Matter::query()->where($where)
            ->with([
                'folder:id,name,number',
                'parties' => static fn ($q) => $q->where('isClient', true)->with('contact:id,name'),
                'parentMatter:id,visibility,createdById,responsibleId,responsibleTeamId,teamId',
                'responsibleTeam:id,name',
            ])
            ->withCount(['attached as attachedCount' => static fn ($q) => $q->whereNull('deletedAt')->where($visible)]);
    }

    /** @param array<string, array{id: string, name: string, color: string}> $tags */
    private function toListItem(Matter $m, array $tags = []): array
    {
        $clients = $m->parties->all();
        usort($clients, static fn ($a, $b) => (int) $b->isMainClient - (int) $a->isMainClient);
        $forum = Matters::formatMatterCourt($m);

        return [
            'id' => $m->id,
            'recordNumber' => Matters::formatMatterRecordNumber($m->recordNumber),
            'title' => $m->title,
            'type' => $m->type,
            'status' => $m->status,
            'instance' => $m->instance,
            'cnjNumber' => $m->cnjNumber,
            'clientNames' => array_map(static fn ($p) => $p->contact->name, $clients),
            'clientIds' => array_map(static fn ($p) => $p->contact->id, $clients),
            'subject' => $m->subject,
            'folder' => $m->folder?->toArray(),
            'actionType' => $m->actionType,
            'forum' => $forum !== '' ? $forum : null,
            'claimValue' => $m->claimValue,
            'lastMovementAt' => $m->lastMovementAt,
            'isImportant' => $m->isImportant,
            'isMonitored' => $m->isMonitored,
            'monitorStatus' => $m->monitorStatus,
            'responsibleId' => $m->responsibleId,
            'responsibleTeamId' => $m->responsibleTeamId,
            'responsibleTeamName' => $m->responsibleTeam?->name,
            'createdById' => $m->createdById,
            'parentMatterId' => $m->parentMatter && Permissions::canViewMatter(Ctx::member(), $m->parentMatter) ? $m->parentMatterId : null,
            'attachedCount' => (int) $m->attachedCount,
            'createdAt' => $m->createdAt,
            'distributedAt' => $m->distributedAt,
            'closedAt' => $m->closedAt,
            'tags' => TagsService::present($m->tagIds, $tags),
        ];
    }

    public function search(array $s): array
    {
        $where = $this->buildWhere($s);
        $offset = Pagination::decodeCursor($s['cursor'] ?? null);
        $rows = $this->orderBy($this->listQuery($where), $s['sort'] ?? null)->offset($offset)->limit($s['limit'] + 1)->get();
        $total = Matter::query()->where($where)->count();
        $tags = TagsService::lookup($rows->pluck('tagIds'));
        $page = Pagination::toPage($rows->map(fn (Matter $r) => $this->toListItem($r, $tags))->all(), $offset, $s['limit'], $total);
        // Total geral (sem filtros além de visibilidade) para "N de M processos".
        $grandTotal = Matter::query()->whereNull('deletedAt')->where($this->access->visibilityWhere())->count();

        return $page + ['grandTotal' => $grandTotal];
    }

    /** @return list<array<string, mixed>> */
    public function listAll(array $f, ?string $sort = null, int $max = 5000): array
    {
        $rows = $this->orderBy($this->listQuery($this->buildWhere($f)), $sort)->limit($max + 1)->get();
        if ($rows->count() > $max) {
            throw Errors::rule('REPORT_LIMIT_EXCEEDED', 'O relatório permite até '.number_format($max, 0, ',', '.').' processos. Refine os filtros.');
        }

        $tags = TagsService::lookup($rows->pluck('tagIds'));

        return $rows->map(fn (Matter $r) => $this->toListItem($r, $tags))->all();
    }
}
