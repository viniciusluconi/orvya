<?php

namespace App\Modules\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\MatterAccess;
use Illuminate\Support\Carbon;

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

    /** @return list<array{id: string, title: string, type: string, typeLabel: string, subtitle: ?string, link: string}> */
    public function search(string $qRaw, string $type, int $perType = 20): array
    {
        $q = mb_substr(Js::trim($qRaw), 0, 100);
        $recordNumber = Matters::parseMatterRecordNumber($q);
        if (Js::length($q) < 2 && $recordNumber === null) {
            return [];
        }
        $tenantId = Ctx::tenantId();
        $member = Ctx::member();
        $like = '%'.Db::likeEscape($q).'%';
        $digits = Validators::onlyDigits($q);
        $document = Validators::documentTerm($q);
        $cnjLike = strlen($digits) >= 4 ? "%$digits%" : null;
        $want = static fn (string $t) => ($type === 'all' || $type === $t) && (Js::length($q) >= 2 || $t === 'lawsuit' || $t === 'case');
        $wantActivities = array_values(array_filter(['task', 'deadline', 'hearing', 'event'], $want));
        $wantMatterTypes = array_values(array_filter([$want('lawsuit') ? 'LAWSUIT' : null, $want('case') ? 'CASE' : null]));
        $wantInstances = array_values(array_filter([$want('appeal') ? 'APPEAL' : null, $want('incident') ? 'INCIDENT' : null]));
        $limit = $type === 'all' ? $perType : 100;
        $visibleMatter = static fn ($m) => Permissions::canViewMatter($member, $m);
        $pat = 'f_unaccent(lower(?))';

        return Db::tx(function () use ($tenantId, $member, $like, $document, $cnjLike, $recordNumber, $want, $wantActivities, $wantMatterTypes, $wantInstances, $limit, $visibleMatter, $pat) {
            $db = Db::app();
            $out = [];

            if ($wantMatterTypes !== []) {
                $sql = 'SELECT id, "recordNumber", title, type::text AS type, "cnjNumber", status::text AS status, visibility::text AS visibility, "createdById", "responsibleId", "teamId"
                    FROM "Matter"
                    WHERE "tenantId" = ? AND "deletedAt" IS NULL AND type::text = ANY(?::text[])
                      AND ('.self::un('title')." LIKE $pat";
                $bindings = [$tenantId, Db::arrayParam($wantMatterTypes), $like];
                if ($cnjLike !== null) {
                    $sql .= ' OR "cnjNumber" LIKE ?';
                    $bindings[] = $cnjLike;
                }
                if ($recordNumber !== null) {
                    $sql .= ' OR "recordNumber" = ?';
                    $bindings[] = $recordNumber;
                }
                $sql .= ') ORDER BY ';
                if ($recordNumber !== null) {
                    $sql .= 'CASE WHEN "recordNumber" = ? THEN 0 ELSE 1 END, ';
                    $bindings[] = $recordNumber;
                }
                $sql .= '"updatedAt" DESC LIMIT ?';
                $bindings[] = $limit * 3;
                $rows = array_filter($db->select($sql, $bindings), $visibleMatter);
                foreach (array_slice($rows, 0, $limit * count($wantMatterTypes)) as $m) {
                    $t = $m->type === 'CASE' ? 'case' : 'lawsuit';
                    $subtitle = self::joined(['Ficha '.Matters::formatMatterRecordNumber((int) $m->recordNumber), $m->cnjNumber ? Validators::formatCnj($m->cnjNumber) : null, $m->status === 'CLOSED' ? 'Encerrado' : null]);
                    $out[] = ['id' => $m->id, 'title' => $m->title, 'type' => $t, 'typeLabel' => self::SEARCH_TYPE_LABEL[$t], 'subtitle' => $subtitle !== '' ? $subtitle : null, 'link' => "/app/matters/{$m->id}"];
                }
            }

            if ($wantInstances !== []) {
                $sql = 'SELECT i.id, i.kind, i.instance, i."cnjNumber", m.id AS "matterId", m.title, m.visibility::text AS visibility, m."createdById", m."responsibleId", m."responsibleTeamId", m."teamId"
                    FROM "MatterInstance" i JOIN "Matter" m ON m.id = i."matterId"
                    WHERE i."tenantId" = ? AND m."deletedAt" IS NULL AND i.kind = ANY(?::text[])
                      AND ('.self::un('m.title')." LIKE $pat";
                $bindings = [$tenantId, Db::arrayParam($wantInstances), $like];
                if ($cnjLike !== null) {
                    $sql .= ' OR i."cnjNumber" LIKE ?';
                    $bindings[] = $cnjLike;
                }
                $sql .= ') ORDER BY i."createdAt" DESC LIMIT ?';
                $bindings[] = $limit * 3;
                $rows = array_filter($db->select($sql, $bindings), $visibleMatter);
                foreach (array_slice($rows, 0, $limit * count($wantInstances)) as $r) {
                    $t = $r->kind === 'INCIDENT' ? 'incident' : 'appeal';
                    $out[] = ['id' => $r->id, 'title' => $r->title, 'type' => $t, 'typeLabel' => self::SEARCH_TYPE_LABEL[$t], 'subtitle' => $r->cnjNumber ? Validators::formatCnj($r->cnjNumber) : $r->instance, 'link' => "/app/matters/{$r->matterId}?instance={$r->id}"];
                }
            }

            if ($wantActivities !== []) {
                $types = [];
                foreach (self::ACTIVITY_TYPE as $activityType => $searchType) {
                    if (in_array($searchType, $wantActivities, true)) {
                        $types[] = $activityType;
                    }
                }
                [$visibleSql, $visibleBindings] = MatterAccess::visibleActivitySql($member, 'a');
                $sql = 'SELECT a.id, a.title, a.type::text AS type, a.status::text AS status, a."startAt", a."dueDate", a."matterId", m.title AS "mTitle",
                           m.visibility::text AS visibility, m."createdById" AS "mCreatedById", m."responsibleId" AS "mResponsibleId", m."responsibleTeamId" AS "mResponsibleTeamId", m."teamId"
                    FROM "Activity" a LEFT JOIN "Matter" m ON m.id = a."matterId"
                    WHERE a."tenantId" = ? AND a."deletedAt" IS NULL
                      AND '.$visibleSql.'
                      AND a.type::text = ANY(?::text[]) AND '.self::un('a.title')." LIKE $pat
                    ORDER BY a.\"updatedAt\" DESC LIMIT ?";
                $rows = $db->select($sql, [$tenantId, ...$visibleBindings, Db::arrayParam($types), $like, $limit * 2 * count($types)]);
                $perTypeCount = [];
                foreach ($rows as $a) {
                    if ($a->matterId && $a->visibility && ! $visibleMatter((object) ['visibility' => $a->visibility, 'createdById' => $a->mCreatedById, 'responsibleId' => $a->mResponsibleId, 'responsibleTeamId' => $a->mResponsibleTeamId, 'teamId' => $a->teamId])) {
                        continue;
                    }
                    $t = self::ACTIVITY_TYPE[$a->type];
                    $perTypeCount[$t] = ($perTypeCount[$t] ?? 0) + 1;
                    if ($perTypeCount[$t] > $limit) {
                        continue;
                    }
                    $when = self::fmtDate($a->dueDate) ?? ($a->startAt ? Carbon::parse($a->startAt, 'UTC')->setTimezone('America/Sao_Paulo')->format('d/m/Y, H:i') : null);
                    $subtitle = self::joined([$when, $a->mTitle, $a->status === 'DONE' ? 'Concluída' : null]);
                    $out[] = ['id' => $a->id, 'title' => $a->title, 'type' => $t, 'typeLabel' => self::SEARCH_TYPE_LABEL[$t], 'subtitle' => $subtitle !== '' ? $subtitle : null, 'link' => "/app/workspace?activity={$a->id}"];
                }
            }

            if ($want('consultation')) {
                [$visibleSql, $visibleBindings] = MatterAccess::visibleMatterLinkSql($member, 'Consultation');
                $rows = $db->select('SELECT id, subject, status, "createdAt" FROM "Consultation"
                    WHERE "tenantId" = ? AND "deletedAt" IS NULL AND '.$visibleSql.' AND '.self::un('subject')." LIKE $pat
                    ORDER BY \"updatedAt\" DESC LIMIT ?", [$tenantId, ...$visibleBindings, $like, $limit]);
                foreach ($rows as $c) {
                    $out[] = ['id' => $c->id, 'title' => $c->subject, 'type' => 'consultation', 'typeLabel' => self::SEARCH_TYPE_LABEL['consultation'], 'subtitle' => self::joined([self::fmtDate($c->createdAt), $c->status === 'CLOSED' ? 'Encerrado' : null]), 'link' => "/app/consultations/{$c->id}"];
                }
            }

            if ($want('contact')) {
                $sql = 'SELECT id, name, nickname, "isClient", kind::text AS kind FROM "Contact"
                    WHERE "tenantId" = ? AND "deletedAt" IS NULL
                      AND ('.self::un('name')." LIKE $pat OR ".self::un("coalesce(nickname, '')")." LIKE $pat";
                $bindings = [$tenantId, $like, $like];
                if (strlen($document) >= 5) {
                    $sql .= " OR documents->>'cpf' LIKE ? OR documents->>'cnpj' LIKE ?";
                    array_push($bindings, "%$document%", "%$document%");
                }
                $sql .= ') ORDER BY name ASC LIMIT ?';
                $bindings[] = $limit;
                foreach ($db->select($sql, $bindings) as $c) {
                    $out[] = ['id' => $c->id, 'title' => $c->name, 'type' => 'contact', 'typeLabel' => self::SEARCH_TYPE_LABEL['contact'], 'subtitle' => self::joined([$c->isClient ? 'Cliente' : 'Contato', $c->nickname]), 'link' => "/app/contacts/{$c->id}/data"];
                }
            }

            return $out;
        });
    }
}
