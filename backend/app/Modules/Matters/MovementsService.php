<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Core\Support\Sanitize;
use App\Models\MatterInstance;
use App\Models\Membership;
use App\Models\Movement;
use Closure;
use Illuminate\Support\Carbon;

/** Andamentos manuais e automáticos do processo e a lista global. */
class MovementsService
{
    public function __construct(private MattersService $matters) {}

    private function where(array $q): Closure
    {
        return static function ($w) use ($q) {
            if (Js::truthy($q['instanceId'] ?? null)) {
                if ($q['instanceId'] === 'ROOT') {
                    $w->whereNull('instanceId');
                } else {
                    $w->where('instanceId', $q['instanceId']);
                }
            }
            if ($q['source'] === 'NOT_PUBLICATION') {
                $w->where('source', '!=', 'PUBLICATION');
            } elseif ($q['source'] !== 'ALL') {
                $w->where('source', $q['source']);
            }
            $term = Js::trim((string) ($q['q'] ?? ''));
            if ($term !== '') {
                $like = '%'.Db::likeEscape($term).'%';
                $w->where(static fn ($o) => $o->whereRaw(...Db::longTextLike('contentHtml', $term))->orWhereHas('matter', static fn ($m) => $m->whereRaw(Db::textLike('title'), [$like])));
            }
        };
    }

    /** O que o formulário do andamento edita. */
    private static function version(Movement $row): string
    {
        return md5((string) json_encode([$row->contentHtml, $row->occurredAt, $row->responsibleId, $row->instanceId, (bool) $row->shareWithClient]));
    }

    /** @param iterable<Movement> $rows @return list<array<string, mixed>> */
    private function decorate(iterable $rows): array
    {
        $rows = collect($rows)->values();
        $names = $this->matters->userNames($rows->flatMap(static fn ($r) => [$r->responsibleId, $r->createdById])->all());
        $member = Ctx::member();

        return $rows->map(static function (Movement $r) use ($names, $member) {
            $editable = $r->source === 'MANUAL' && Permissions::canEditRecord($member, ['createdById' => $r->createdById ?? '', 'responsibleId' => $r->responsibleId]);

            return $r->toArray() + [
                'version' => $r->source === 'MANUAL' ? self::version($r) : null,
                'responsibleName' => Js::truthy($r->responsibleId) ? ($names[$r->responsibleId] ?? null) : null,
                'createdByName' => Js::truthy($r->createdById) ? ($names[$r->createdById] ?? null) : null,
                'courtDocuments' => CourtDocuments::supports($r),
                'eventNumber' => AutomaticMovements::eventNumberOf($r),
                'permissions' => ['canEdit' => $editable, 'canDelete' => $r->source === 'MANUAL' && ($editable || Permissions::canDeleteRecord($member, ['createdById' => $r->createdById ?? '']))],
            ];
        })->all();
    }

    public function listForMatter(string $matterId, array $q): array
    {
        $this->matters->getVisible($matterId);
        $where = $this->where($q);
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $rows = Movement::query()->where($where)->where('matterId', $matterId)
            ->orderByDesc('occurredAt')->orderByDesc('createdAt')->orderByDesc('id')->offset($offset)->limit($q['limit'] + 1)->get();
        $total = Movement::query()->where($where)->where('matterId', $matterId)->count();
        $page = Pagination::toPage($rows->all(), $offset, $q['limit'], $total);
        $page['items'] = $this->matters->withLinkedHearings($matterId, $this->decorate($page['items']));

        return $page;
    }

    /** Quantos andamentos vêm antes deste em `listForMatter` (mesmos filtros e ordem), para abrir a página certa. */
    public function positionInMatter(string $matterId, string $movementId, array $q): array
    {
        $this->matters->getVisible($matterId);
        $scope = $this->where($q);
        $target = Movement::query()->where($scope)->where('matterId', $matterId)->where('id', $movementId)->first(['occurredAt', 'createdAt']);
        if (! $target) {
            throw Errors::notFound('Andamento não encontrado.');
        }
        $occurredAt = $target->occurredAt;
        $createdAt = $target->createdAt;
        $position = Movement::query()->where($scope)->where('matterId', $matterId)->where(static function ($o) use ($occurredAt, $createdAt, $movementId) {
            $o->where('occurredAt', '>', $occurredAt)
                ->orWhere(static fn ($w) => $w->where('occurredAt', $occurredAt)->where('createdAt', '>', $createdAt))
                ->orWhere(static fn ($w) => $w->where('occurredAt', $occurredAt)->where('createdAt', $createdAt)->where('id', '>', $movementId));
        })->count();

        return ['position' => $position];
    }

    /** Andamentos globais: andamentos de todos os processos visíveis. */
    public function listGlobal(array $q): array
    {
        $filter = $this->where($q);
        $visibility = $this->matters->visibilityWhere();
        $where = static function ($w) use ($q, $filter, $visibility) {
            $filter($w);
            if (Js::truthy($q['matterId'] ?? null)) {
                $w->where('matterId', $q['matterId']);
            }
            $w->whereHas('matter', static fn ($m) => $m->whereNull('deletedAt')->where($visibility));
        };
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $rows = Movement::query()->where($where)->with('matter:id,title,type,cnjNumber')
            ->orderByDesc('occurredAt')->orderByDesc('createdAt')->orderByDesc('id')->offset($offset)->limit($q['limit'] + 1)->get();
        $total = Movement::query()->where($where)->count();
        $page = Pagination::toPage($rows->all(), $offset, $q['limit'], $total);
        $page['items'] = $this->decorate($page['items']);

        return $page;
    }

    /** Na edição (`$current`), o responsável gravado que saiu do escritório não impede corrigir o resto. */
    private function validate(string $matterId, array $b, ?Movement $current = null): string
    {
        $html = Sanitize::cleanHtml($b['contentHtml']);
        if (Sanitize::plainText($html) === '') {
            throw Errors::field('contentHtml', 'Obrigatório');
        }
        if (Js::truthy($b['responsibleId'] ?? null) && $b['responsibleId'] !== $current?->responsibleId) {
            $membership = Membership::admin()->where('tenantId', Ctx::tenantId())->where('userId', $b['responsibleId'])->first();
            if (! $membership || $membership->status !== 'ACTIVE' || $membership->isCustomerPortal) {
                throw Errors::field('responsibleId', 'Responsável inválido');
            }
        }
        if (Js::truthy($b['instanceId'] ?? null) && ! MatterInstance::query()->where('id', $b['instanceId'])->where('matterId', $matterId)->exists()) {
            throw Errors::field('instanceId', 'Instância inválida');
        }

        return $html;
    }

    public function create(string $matterId, array $b): array
    {
        // Compartilhar com o Portal do Cliente é ato sobre o processo: exige poder editá-lo.
        if ($b['shareWithClient']) {
            $this->matters->getEditable($matterId);
        } else {
            $this->matters->getVisible($matterId);
        }
        $html = $this->validate($matterId, $b);
        $row = Movement::query()->create([
            'tenantId' => Ctx::tenantId(),
            'matterId' => $matterId,
            'instanceId' => $b['instanceId'],
            'source' => 'MANUAL',
            'occurredAt' => MattersUtil::localDateTime($b['date'], $b['time']),
            'contentHtml' => $html,
            'responsibleId' => $b['responsibleId'] ?? Ctx::userId(),
            'shareWithClient' => $b['shareWithClient'],
            'sharedAt' => $b['shareWithClient'] ? Carbon::now() : null,
            'createdById' => Ctx::userId(),
        ]);
        $this->matters->refreshLastMovement($matterId);

        return $this->decorate([$row])[0];
    }

    private function getManual(string $matterId, string $id): Movement
    {
        $this->matters->getVisible($matterId);
        $row = Movement::query()->where('id', $id)->where('matterId', $matterId)->first();
        if (! $row) {
            throw Errors::notFound('Andamento não encontrado.');
        }
        if ($row->source !== 'MANUAL') {
            throw Errors::rule('MOVEMENT_AUTOMATIC', 'Andamentos automáticos não podem ser alterados.');
        }

        return $row;
    }

    public function update(string $matterId, string $id, array $b, ?string $ifMatch = null): array
    {
        $row = $this->getManual($matterId, $id);
        if (! Permissions::canEditRecord(Ctx::member(), ['createdById' => $row->createdById ?? '', 'responsibleId' => $row->responsibleId])) {
            throw Errors::forbidden();
        }
        $row = Db::tx(function () use ($matterId, $id, $b, $ifMatch) {
            // Travado até gravar: de duas edições ao mesmo tempo, a segunda recebe o aviso.
            $row = Movement::query()->where('id', $id)->where('matterId', $matterId)->lockForUpdate()->first() ?? throw Errors::notFound('Andamento não encontrado.');
            $expected = trim((string) preg_replace('~^W/~', '', (string) $ifMatch), '"');
            if ($expected !== '' && $expected !== self::version($row)) {
                throw Errors::conflict('VERSION_CONFLICT', 'Este andamento foi alterado por outra pessoa enquanto você editava. Carregue a versão atual e refaça a sua alteração.', ['movement' => $this->decorate([$row])[0]]);
            }
            if ($b['shareWithClient'] && ! $row->shareWithClient) {
                $this->matters->getEditable($matterId);
            }
            $html = $this->validate($matterId, $b, $row);
            // Desde quando está compartilhado: o aviso ao cliente conta a novidade daqui, não da criação.
            $sharedAt = match (true) {
                ! $b['shareWithClient'] => null,
                $row->shareWithClient => $row->sharedAt ?? $row->createdAt,
                default => Carbon::now(),
            };
            $row->update(['contentHtml' => $html, 'occurredAt' => MattersUtil::localDateTime($b['date'], $b['time']), 'responsibleId' => $b['responsibleId'] ?? $row->responsibleId, 'shareWithClient' => $b['shareWithClient'], 'sharedAt' => $sharedAt, 'instanceId' => $b['instanceId']]);

            return $row;
        });
        $this->matters->refreshLastMovement($matterId);

        return $this->decorate([$row])[0];
    }

    public function remove(string $matterId, string $id): void
    {
        $row = $this->getManual($matterId, $id);
        $m = Ctx::member();
        if (! Permissions::canEditRecord($m, ['createdById' => $row->createdById ?? '', 'responsibleId' => $row->responsibleId]) && ! Permissions::canDeleteRecord($m, ['createdById' => $row->createdById ?? ''])) {
            throw Errors::forbidden();
        }
        $row->delete();
        $this->matters->refreshLastMovement($matterId);
    }
}
