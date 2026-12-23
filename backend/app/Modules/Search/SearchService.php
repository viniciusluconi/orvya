<?php

namespace App\Modules\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\MatterAccess;
use App\Core\Support\Pagination;
use Illuminate\Support\Carbon;
use stdClass;

/** Busca global: LIKE + f_unaccent sobre atividades, processos/casos, recursos/desdobramentos, atendimentos e contatos. */
class SearchService
{
    public const SEARCH_TYPES = ['task', 'deadline', 'hearing', 'event', 'lawsuit', 'case', 'appeal', 'incident', 'consultation', 'contact'];

    public const SEARCH_TYPE_LABEL = [
        'task' => 'Tarefa', 'deadline' => 'Prazo', 'hearing' => 'Audiência', 'event' => 'Evento', 'lawsuit' => 'Processo judicial',
        'case' => 'Processo extrajudicial', 'appeal' => 'Recurso', 'incident' => 'Desdobramento', 'consultation' => 'Atendimento', 'contact' => 'Contato',
    ];

    private const ACTIVITY_TYPE = ['TASK' => 'task', 'DEADLINE' => 'deadline', 'HEARING' => 'hearing', 'EVENT' => 'event'];

    private static function fmtDate(?string $value): ?string
    {
        return $value ? Carbon::parse($value, 'UTC')->format('d/m/Y') : null;
    }

    /** @param list<string|null> $parts */
    private static function joined(array $parts): string
    {
        return implode(' · ', array_values(array_filter($parts, Js::truthy(...))));
    }

    private static function un(string $column): string
    {
        return "f_unaccent(lower($column))";
    }

    /** Resultados em lista, com `$perType` por tipo na aba Todos e 100 nas outras. @return list<array{id: string, title: string, type: string, typeLabel: string, subtitle: ?string, link: string}> */
    public function search(string $qRaw, string $type, int $perType = 20): array
    {
        return $this->find($qRaw, $type, $type === 'all' ? $perType : 100, 0)['items'];
    }

    /**
     * Resultados com o total de cada tipo: na aba Todos, os `$limit` primeiros de cada um; nas outras, uma página.
     *
     * @return array{items: list<array<string, mixed>>, nextCursor: string|null, total: int, totals: array<string, int>|stdClass}
     */
    public function page(string $qRaw, string $type, int $limit, ?string $cursor): array
    {
        $offset = $type === 'all' ? 0 : Pagination::decodeCursor($cursor);
        ['items' => $items, 'totals' => $totals] = $this->find($qRaw, $type, $limit, $offset);
        $total = array_sum($totals);

        return ['items' => $items, 'nextCursor' => $type !== 'all' && $offset + $limit < $total ? Pagination::encodeCursor($offset + $limit) : null, 'total' => $total, 'totals' => Js::obj($totals)];
    }

    /** @return array{items: list<array<string, mixed>>, totals: array<string, int>} totais só dos tipos com resultado na página */
    private function find(string $qRaw, string $type, int $limit, int $offset): array
    {
        $q = mb_substr(Js::trim($qRaw), 0, 100);
        $recordNumber = Matters::parseMatterRecordNumber($q);
        if (Js::length($q) < 2 && $recordNumber === null) {
            return ['items' => [], 'totals' => []];
        }
        $tenantId = Ctx::tenantId();
        $member = Ctx::member();
        $like = '%'.Db::likeEscape($q).'%';
        $digits = Validators::onlyDigits($q);
        $document = Validators::documentTerm($q);
        $cnjLike = strlen($digits) >= 4 ? "%$digits%" : null;
        $want = static fn (string $t) => ($type === 'all' || $type === $t) && (Js::length($q) >= 2 || $t === 'lawsuit' || $t === 'case');
        $wantActivities = array_keys(array_filter(self::ACTIVITY_TYPE, $want));
        $wantMatterTypes = array_values(array_filter([$want('lawsuit') ? 'LAWSUIT' : null, $want('case') ? 'CASE' : null]));
        $wantInstances = array_values(array_filter([$want('appeal') ? 'APPEAL' : null, $want('incident') ? 'INCIDENT' : null]));
        $pat = 'f_unaccent(lower(?))';

        return Db::tx(function () use ($tenantId, $member, $like, $document, $cnjLike, $recordNumber, $want, $wantActivities, $wantMatterTypes, $wantInstances, $limit, $offset, $pat) {
            $out = [];
            $totals = [];
            // Página de cada tipo (`kind`) já filtrada pelo que a pessoa vê, com o total de cada um.
            $rows = static function (string $columns, string $from, string $kind, string $order, array $bindings) use ($limit, $offset): array {
                return Db::app()->select("SELECT * FROM (
                        SELECT $columns, row_number() OVER (PARTITION BY $kind ORDER BY $order) AS position, row_number() OVER (ORDER BY $order) AS place, count(*) OVER (PARTITION BY $kind) AS total
                        FROM $from
                    ) found WHERE position > ? AND position <= ? ORDER BY place", [...$bindings, $offset, $offset + $limit]);
            };

            if ($wantMatterTypes !== []) {
                [$visibleSql, $visibleBindings] = MatterAccess::visibleMatterSql($member);
                $where = '"Matter" m WHERE m."tenantId" = ? AND '.$visibleSql.' AND m.type::text = ANY(?::text[])
                      AND ('.self::un('m.title')." LIKE $pat";
                $bindings = [$tenantId, ...$visibleBindings, Db::arrayParam($wantMatterTypes), $like];
                if ($cnjLike !== null) {
                    $where .= ' OR m."cnjNumber" LIKE ?';
                    $bindings[] = $cnjLike;
                }
                $order = 'm."updatedAt" DESC, m.id';
                if ($recordNumber !== null) {
                    $where .= ' OR m."recordNumber" = ?';
                    $bindings[] = $recordNumber;
                    // O número da ficha vem primeiro (inteiro já interpretado).
                    $order = "(m.\"recordNumber\" = $recordNumber) DESC, $order";
                }
                foreach ($rows('m.id, m."recordNumber", m.title, m.type::text AS type, m."cnjNumber", m.status::text AS status', "$where)", 'm.type', $order, $bindings) as $m) {
                    $t = $m->type === 'CASE' ? 'case' : 'lawsuit';
                    $totals[$t] = (int) $m->total;
                    $subtitle = self::joined(['Ficha '.Matters::formatMatterRecordNumber((int) $m->recordNumber), $m->cnjNumber ? Validators::formatCnj($m->cnjNumber) : null, $m->status === 'CLOSED' ? 'Encerrado' : null]);
                    $out[] = ['id' => $m->id, 'title' => $m->title, 'type' => $t, 'typeLabel' => self::SEARCH_TYPE_LABEL[$t], 'subtitle' => $subtitle !== '' ? $subtitle : null, 'link' => "/app/matters/{$m->id}"];
                }
            }

            if ($wantInstances !== []) {
                [$visibleSql, $visibleBindings] = MatterAccess::visibleMatterSql($member);
                $where = '"MatterInstance" i JOIN "Matter" m ON m.id = i."matterId"
                    WHERE i."tenantId" = ? AND '.$visibleSql.' AND i.kind = ANY(?::text[])
                      AND ('.self::un('m.title')." LIKE $pat";
                $bindings = [$tenantId, ...$visibleBindings, Db::arrayParam($wantInstances), $like];
                if ($cnjLike !== null) {
                    $where .= ' OR i."cnjNumber" LIKE ?';
                    $bindings[] = $cnjLike;
                }
                foreach ($rows('i.id, i.kind, i.instance, i."cnjNumber", m.id AS "matterId", m.title', "$where)", 'i.kind', 'i."createdAt" DESC, i.id', $bindings) as $r) {
                    $t = $r->kind === 'INCIDENT' ? 'incident' : 'appeal';
                    $totals[$t] = (int) $r->total;
                    $out[] = ['id' => $r->id, 'title' => $r->title, 'type' => $t, 'typeLabel' => self::SEARCH_TYPE_LABEL[$t], 'subtitle' => $r->cnjNumber ? Validators::formatCnj($r->cnjNumber) : (Enums::INSTANCE_LABEL[$r->instance] ?? $r->instance), 'link' => "/app/matters/{$r->matterId}?instance={$r->id}"];
                }
            }

            if ($wantActivities !== []) {
                [$visibleSql, $visibleBindings] = MatterAccess::visibleActivitySql($member, 'a');
                $found = $rows('a.id, a.title, a.type::text AS type, a.status::text AS status, a."startAt", a."dueDate", m.title AS "mTitle"',
                    '"Activity" a LEFT JOIN "Matter" m ON m.id = a."matterId"
                    WHERE a."tenantId" = ? AND a."deletedAt" IS NULL AND '.$visibleSql.'
                      AND a.type::text = ANY(?::text[]) AND '.self::un('a.title')." LIKE $pat",
                    'a.type', 'a."updatedAt" DESC, a.id', [$tenantId, ...$visibleBindings, Db::arrayParam($wantActivities), $like]);
                foreach ($found as $a) {
                    $t = self::ACTIVITY_TYPE[$a->type];
                    $totals[$t] = (int) $a->total;
                    $when = self::fmtDate($a->dueDate) ?? ($a->startAt ? Carbon::parse($a->startAt, 'UTC')->setTimezone('America/Sao_Paulo')->format('d/m/Y, H:i') : null);
                    $subtitle = self::joined([$when, $a->mTitle, $a->status === 'DONE' ? 'Concluída' : null]);
                    $out[] = ['id' => $a->id, 'title' => $a->title, 'type' => $t, 'typeLabel' => self::SEARCH_TYPE_LABEL[$t], 'subtitle' => $subtitle !== '' ? $subtitle : null, 'link' => "/app/workspace?activity={$a->id}"];
                }
            }

            if ($want('consultation')) {
                [$visibleSql, $visibleBindings] = MatterAccess::visibleMatterLinkSql($member, 'Consultation');
                $found = $rows('id, subject, status, "createdAt"',
                    '"Consultation" WHERE "tenantId" = ? AND "deletedAt" IS NULL AND '.$visibleSql.' AND '.self::un('subject')." LIKE $pat",
                    '"tenantId"', '"updatedAt" DESC, id', [$tenantId, ...$visibleBindings, $like]);
                foreach ($found as $c) {
                    $totals['consultation'] = (int) $c->total;
                    $day = Carbon::parse($c->createdAt, 'UTC')->setTimezone('America/Sao_Paulo')->format('d/m/Y');
                    $out[] = ['id' => $c->id, 'title' => $c->subject, 'type' => 'consultation', 'typeLabel' => self::SEARCH_TYPE_LABEL['consultation'], 'subtitle' => self::joined([$day, $c->status === 'CLOSED' ? 'Encerrado' : null]), 'link' => "/app/consultations/{$c->id}"];
                }
            }

            if ($want('contact')) {
                $where = '"Contact" WHERE "tenantId" = ? AND "deletedAt" IS NULL
                      AND ('.self::un('name')." LIKE $pat OR ".self::un("coalesce(nickname, '')")." LIKE $pat";
                $bindings = [$tenantId, $like, $like];
                if (strlen($document) >= 5) {
                    $where .= " OR documents->>'cpf' LIKE ? OR documents->>'cnpj' LIKE ?";
                    array_push($bindings, "%$document%", "%$document%");
                }
                foreach ($rows('id, name, nickname, "isClient"', "$where)", '"tenantId"', 'name ASC, id', $bindings) as $c) {
                    $totals['contact'] = (int) $c->total;
                    $out[] = ['id' => $c->id, 'title' => $c->name, 'type' => 'contact', 'typeLabel' => self::SEARCH_TYPE_LABEL['contact'], 'subtitle' => self::joined([$c->isClient ? 'Cliente' : 'Contato', $c->nickname]), 'link' => "/app/contacts/{$c->id}/data"];
                }
            }

            return ['items' => $out, 'totals' => $totals];
        });
    }
}
