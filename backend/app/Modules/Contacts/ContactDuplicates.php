<?php

namespace App\Modules\Contacts;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Shared\Validators;
use App\Models\Contact;

/**
 * Contatos repetidos: o aviso no cadastro e na importação (CPF/CNPJ, e-mail ou telefone já usados) e a tela "Possíveis
 * duplicados", que lista pares parecidos para a mesclagem. É aviso, não bloqueio: dois contatos podem dividir um
 * telefone de escritório ou um e-mail de família.
 */
class ContactDuplicates
{
    /** Telefone com menos dígitos que isso não identifica ninguém (ramal, código curto). */
    private const MIN_PHONE_DIGITS = 8;

    /** Chaves comparáveis: documento só com dígitos, e-mail em minúsculas, telefone só com dígitos. */
    public static function keys(?string $document, ?string $email, ?string $phone): array
    {
        $doc = Validators::onlyDigits((string) $document);
        $mail = mb_strtolower(trim((string) $email));
        $tel = Validators::onlyDigits((string) $phone);

        return [
            'document' => strlen($doc) >= 11 ? $doc : null,
            'email' => $mail !== '' ? $mail : null,
            'phone' => strlen($tel) >= self::MIN_PHONE_DIGITS ? $tel : null,
        ];
    }

    /**
     * Contatos (não excluídos) com o mesmo documento, e-mail ou telefone, e o que bateu em cada um.
     *
     * @return list<array{id: string, name: string, matches: list<string>}>
     */
    public function find(?string $document, ?string $email, ?string $phone, ?string $excludeId = null, int $limit = 5): array
    {
        $k = self::keys($document, $email, $phone);
        if ($k['document'] === null && $k['email'] === null && $k['phone'] === null) {
            return [];
        }
        $rows = Db::tx(static fn () => Db::app()->select(
            'SELECT * FROM (SELECT id, name, "createdAt",
                (?::text IS NOT NULL AND (documents->>\'cpf\' = ?::text OR documents->>\'cnpj\' = ?::text)) AS by_document,
                (?::text IS NOT NULL AND jsonb_typeof(emails) = \'array\' AND EXISTS (SELECT 1 FROM jsonb_array_elements(emails) e WHERE lower(e->>\'address\') = ?::text)) AS by_email,
                (?::text IS NOT NULL AND jsonb_typeof(phones) = \'array\' AND EXISTS (SELECT 1 FROM jsonb_array_elements(phones) p WHERE regexp_replace(coalesce(p->>\'number\', \'\'), \'\D\', \'\', \'g\') = ?::text)) AS by_phone
             FROM "Contact"
             WHERE "tenantId" = ? AND "deletedAt" IS NULL AND (?::text IS NULL OR id <> ?)) s
             WHERE by_document OR by_email OR by_phone
             ORDER BY "createdAt"
             LIMIT ?',
            [$k['document'], $k['document'], $k['document'], $k['email'], $k['email'], $k['phone'], $k['phone'], Ctx::tenantId(), $excludeId, $excludeId, $limit],
        ));
        $out = [];
        foreach ($rows as $r) {
            $matches = array_keys(array_filter(['document' => $r->by_document, 'email' => $r->by_email, 'phone' => $r->by_phone], static fn ($v) => (bool) $v));
            if ($matches === []) {
                continue;
            }
            $out[] = ['id' => $r->id, 'name' => $r->name, 'matches' => $matches];
        }

        return $out;
    }

    /**
     * Índice dos contatos existentes por documento, e-mail e telefone (para conferir uma planilha inteira de uma vez).
     *
     * @return array<string, array<string, array{id: string, name: string}>>
     */
    public function index(): array
    {
        $rows = Db::tx(static fn () => Db::app()->select(
            'SELECT c.id, c.name, \'document\' AS kind, coalesce(nullif(c.documents->>\'cpf\', \'\'), nullif(c.documents->>\'cnpj\', \'\')) AS v FROM "Contact" c WHERE c."tenantId" = ? AND c."deletedAt" IS NULL
             UNION ALL SELECT c.id, c.name, \'email\', lower(e->>\'address\') FROM "Contact" c, jsonb_array_elements(CASE WHEN jsonb_typeof(c.emails) = \'array\' THEN c.emails ELSE \'[]\'::jsonb END) e WHERE c."tenantId" = ? AND c."deletedAt" IS NULL
             UNION ALL SELECT c.id, c.name, \'phone\', regexp_replace(coalesce(p->>\'number\', \'\'), \'\D\', \'\', \'g\') FROM "Contact" c, jsonb_array_elements(CASE WHEN jsonb_typeof(c.phones) = \'array\' THEN c.phones ELSE \'[]\'::jsonb END) p WHERE c."tenantId" = ? AND c."deletedAt" IS NULL',
            [Ctx::tenantId(), Ctx::tenantId(), Ctx::tenantId()],
        ));
        $index = ['document' => [], 'email' => [], 'phone' => []];
        foreach ($rows as $r) {
            if ($r->v !== null && $r->v !== '' && ! isset($index[$r->kind][$r->v])) {
                $index[$r->kind][$r->v] = ['id' => $r->id, 'name' => $r->name];
            }
        }

        return $index;
    }

    /**
     * Linhas de uma importação com documento, e-mail ou telefone já usados: por um contato que existia (com o link) ou
     * por uma linha anterior da mesma planilha.
     *
     * @param  list<array{line: int, name: string, document: string, email: string, phone: string}>  $rows
     * @param  array<string, array<string, array{id: string, name: string}>>  $existing
     * @return list<array{line: int, contactId: ?string, name: string, matches: list<string>}>
     */
    public function importWarnings(array $rows, array $existing): array
    {
        $seen = ['document' => [], 'email' => [], 'phone' => []];
        $out = [];
        foreach ($rows as $row) {
            $keys = self::keys($row['document'], $row['email'], $row['phone']);
            $hit = null;
            $matches = [];
            foreach ($keys as $kind => $value) {
                if ($value === null) {
                    continue;
                }
                $found = $existing[$kind][$value] ?? $seen[$kind][$value] ?? null;
                if ($found) {
                    $hit ??= $found;
                    $matches[] = $kind;
                }
                $seen[$kind][$value] ??= ['id' => null, 'name' => $row['name']];
            }
            if ($hit) {
                $out[] = ['line' => $row['line'], 'contactId' => $hit['id'], 'name' => $hit['name'], 'matches' => $matches];
            }
        }

        return $out;
    }

    /**
     * Pares de contatos parecidos: mesmo CPF/CNPJ, e-mail, telefone ou nome (sem acento, maiúsculas e espaços a mais).
     * Os mais fortes (mais coincidências) primeiro, até `$limit`, com o total de pares.
     *
     * @return array{items: list<array<string, mixed>>, total: int}
     */
    public function pairs(int $limit = 200): array
    {
        $rows = Db::tx(static fn () => Db::app()->select(
            'WITH c AS (SELECT id, name, documents, emails, phones FROM "Contact" WHERE "tenantId" = ? AND "deletedAt" IS NULL),
             k AS (
                SELECT id, \'document\' AS kind, coalesce(nullif(documents->>\'cpf\', \'\'), nullif(documents->>\'cnpj\', \'\')) AS v FROM c
                UNION ALL SELECT c.id, \'email\', lower(e->>\'address\') FROM c, jsonb_array_elements(CASE WHEN jsonb_typeof(c.emails) = \'array\' THEN c.emails ELSE \'[]\'::jsonb END) e
                UNION ALL SELECT c.id, \'phone\', regexp_replace(coalesce(p->>\'number\', \'\'), \'\D\', \'\', \'g\') FROM c, jsonb_array_elements(CASE WHEN jsonb_typeof(c.phones) = \'array\' THEN c.phones ELSE \'[]\'::jsonb END) p
                UNION ALL SELECT id, \'name\', f_unaccent(lower(regexp_replace(trim(name), \'\s+\', \' \', \'g\'))) FROM c
             ),
             f AS (SELECT DISTINCT id, kind, v FROM k WHERE v IS NOT NULL AND (kind <> \'phone\' OR length(v) >= ?) AND length(v) >= 3)
             SELECT a.id AS a, b.id AS b, array_agg(DISTINCT a.kind) AS kinds, count(DISTINCT a.kind) AS strength, count(*) OVER () AS total
             FROM f a JOIN f b ON a.kind = b.kind AND a.v = b.v AND a.id < b.id
             GROUP BY a.id, b.id
             ORDER BY strength DESC, a.id, b.id
             LIMIT ?',
            [Ctx::tenantId(), self::MIN_PHONE_DIGITS, $limit],
        ));
        if ($rows === []) {
            return ['items' => [], 'total' => 0];
        }
        $ids = array_values(array_unique(array_merge(array_column($rows, 'a'), array_column($rows, 'b'))));
        $contacts = Contact::query()->whereIn('id', $ids)->get(['id', 'name', 'kind', 'isClient', 'documents', 'emails', 'phones', 'createdAt'])->keyBy('id');
        $card = static function (?Contact $c): ?array {
            if (! $c) {
                return null;
            }
            $docs = is_array($c->documents) ? $c->documents : (array) $c->documents;

            return [
                'id' => $c->id, 'name' => $c->name, 'kind' => $c->kind, 'isClient' => $c->isClient,
                'document' => $docs['cpf'] ?? $docs['cnpj'] ?? null,
                'email' => $c->emails[0]['address'] ?? null,
                'phone' => $c->phones[0]['number'] ?? null,
                'createdAt' => $c->createdAt?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'),
            ];
        };
        $order = ['document' => 0, 'email' => 1, 'phone' => 2, 'name' => 3];

        $items = array_values(array_filter(array_map(static function ($r) use ($contacts, $card, $order) {
            $kinds = array_values(array_filter(explode(',', trim((string) $r->kinds, '{}'))));
            usort($kinds, static fn ($x, $y) => ($order[$x] ?? 9) <=> ($order[$y] ?? 9));
            $a = $card($contacts[$r->a] ?? null);
            $b = $card($contacts[$r->b] ?? null);

            return $a && $b ? ['a' => $a, 'b' => $b, 'matches' => $kinds] : null;
        }, $rows)));

        return ['items' => $items, 'total' => (int) $rows[0]->total];
    }
}
