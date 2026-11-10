<?php

namespace App\Modules\Alerts;

use App\Core\Context\Ctx;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\SignatureEnvelope;
use App\Modules\Activities\ActivityUtils;

/** Contexto do vínculo em todas as categorias; consultas em lote e sempre sob as permissões atuais (alert-context.service.ts). */
class AlertContextService
{
    /** Reaproveita o destino persistido, inclusive nas notificações anteriores a este recurso. @return array{kind: string, id: string}|null */
    private static function reference(?string $link): ?array
    {
        if ($link === null || ! str_starts_with($link, '/app/')) {
            return null;
        }
        $parts = parse_url($link);
        $path = (string) ($parts['path'] ?? '');
        parse_str((string) ($parts['query'] ?? ''), $query);
        $param = static function (string $key) use ($query): ?string {
            $value = $query[$key] ?? null;

            return is_array($value) ? ($value[0] ?? null) : $value;
        };
        if (preg_match('~^/app/(matters|contacts|assinaturas)/([\w-]+)(?:/|$)~D', $path, $detail)) {
            return ['kind' => ['matters' => 'matter', 'contacts' => 'contact', 'assinaturas' => 'signature'][$detail[1]], 'id' => $detail[2]];
        }
        if (in_array($path, ['/app/workspace', '/app/calendar'], true) && Js::truthy($param('activity'))) {
            return ['kind' => 'activity', 'id' => $param('activity')];
        }
        if ($path === '/app/lawsuit-search/results' && Js::truthy($param('search'))) {
            return ['kind' => 'search', 'id' => $param('search')];
        }
        if ($path === '/app/financial/bills' && Js::truthy($param('bill'))) {
            return ['kind' => 'bill', 'id' => $param('bill')];
        }

        return null;
    }

    /** @param list<array<string, mixed>> $rows @return list<array<string, mixed>> */
    public function decorate(array $rows): array
    {
        if ($rows === []) {
            return $rows;
        }
        $refs = [];
        foreach ($rows as $row) {
            $refs[$row['id']] = self::reference($row['link'] ?? null);
        }
        $ids = static function (string $kind) use ($refs): array {
            $found = [];
            foreach ($refs as $ref) {
                if (($ref['kind'] ?? null) === $kind) {
                    $found[$ref['id']] = true;
                }
            }

            return array_keys($found);
        };
        $member = Ctx::member();

        $activities = $ids('activity') ? Activity::query()->whereIn('id', $ids('activity'))->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($member))->get(['id', 'title', 'matterId']) : collect();
        $searches = $ids('search') ? LawsuitMonitor::query()->whereIn('id', $ids('search'))->get(['id', 'cnjNumber', 'oabNumber', 'oabUf', 'matterId']) : collect();
        $contacts = $ids('contact') ? Contact::query()->whereIn('id', $ids('contact'))->whereNull('deletedAt')->get(['id', 'name']) : collect();
        $bills = $ids('bill') && Permissions::can($member, 'financial.access') ? Bill::query()->whereIn('id', $ids('bill'))->with('client:id,name')->get(['id', 'number', 'clientId']) : collect();
        $signatures = $ids('signature')
            ? SignatureEnvelope::query()->whereIn('id', $ids('signature'))->whereNull('deletedAt')->where(ActivityUtils::visibleEnvelopeDocumentsWhere($member))->with('document:id,matterId')->get(['id', 'title', 'documentId'])
            : collect();

        $contexts = [];
        foreach ($activities as $row) {
            $contexts["activity:{$row->id}"] = ['contextLabel' => $row->title, 'matterId' => $row->matterId];
        }
        foreach ($searches as $row) {
            $contexts["search:{$row->id}"] = ['matterId' => $row->matterId, 'cnjNumber' => $row->cnjNumber, 'contextLabel' => $row->cnjNumber ? Validators::formatCnj($row->cnjNumber) : ($row->oabNumber ? "OAB {$row->oabNumber}/".($row->oabUf ?? '') : null)];
        }
        foreach ($contacts as $row) {
            $contexts["contact:{$row->id}"] = ['contextLabel' => $row->name];
        }
        foreach ($bills as $row) {
            $contexts["bill:{$row->id}"] = ['contextLabel' => "Fatura nº {$row->number} · {$row->client->name}"];
        }
        foreach ($signatures as $row) {
            $contexts["signature:{$row->id}"] = ['contextLabel' => $row->title, 'matterId' => $row->document->matterId];
        }
        $contextMatters = [];
        foreach ($contexts as $context) {
            if (! empty($context['matterId'])) {
                $contextMatters[] = $context['matterId'];
            }
        }
        $matterIds = array_values(array_unique([...$ids('matter'), ...$contextMatters]));
        $cnjNumbers = array_values(array_filter($searches->pluck('cnjNumber')->all()));
        $matters = $matterIds !== [] || $cnjNumbers !== []
            ? Matter::query()->where(ActivityUtils::visibleMatterWhere($member))
                ->where(static fn ($w) => $w->whereIn('id', $matterIds)->orWhereIn('cnjNumber', $cnjNumbers))
                ->orderBy('id')->get(['id', 'title', 'cnjNumber'])->map(static fn ($m) => $m->toArray())->all()
            : [];
        $byId = array_column($matters, null, 'id');

        return array_map(static function (array $row) use ($refs, $contexts, $byId, $matters) {
            $ref = $refs[$row['id']] ?? null;
            if (! $ref) {
                return $row;
            }
            $context = $contexts["{$ref['kind']}:{$ref['id']}"] ?? null;
            $matter = $row['matter'] ?? $byId[$ref['kind'] === 'matter' ? $ref['id'] : ($context['matterId'] ?? '')] ?? null;
            if (! $matter && ! empty($context['cnjNumber'])) {
                foreach ($matters as $candidate) {
                    if ($candidate['cnjNumber'] === $context['cnjNumber']) {
                        $matter = $candidate;
                        break;
                    }
                }
            }
            // O número da busca já aparece no vínculo do processo; não o duplica.
            $contextLabel = $ref['kind'] === 'search' && $matter ? null : ($context['contextLabel'] ?? null);

            return array_merge($row, ['contextLabel' => $contextLabel, 'matter' => $matter]);
        }, $rows);
    }
}
