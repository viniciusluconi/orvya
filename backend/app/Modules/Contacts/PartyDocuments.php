<?php

namespace App\Modules\Contacts;

use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\MatterParty;
use App\Models\StakeholderRole;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;

/**
 * CPF/CNPJ das partes lido no tribunal (sessão autenticada do Projudi e do eproc do TJPR, desde 16/12/2026), gravado no
 * contato da parte. Só entra em contato sem CPF nem CNPJ, nunca troca um documento já cadastrado e nunca repete num
 * segundo contato do escritório um documento que outro já tem. CNPJ num contato "pessoa" o passa a empresa (a
 * importação criava toda parte como pessoa).
 */
final class PartyDocuments
{
    /**
     * Documento válido de uma parte vinda do motor (`document`, sem máscara).
     *
     * @return array{0: 'cpf'|'cnpj', 1: string}|null
     */
    public static function of(array $party): ?array
    {
        $digits = Validators::cleanCpfCnpj(is_string($party['document'] ?? null) ? $party['document'] : '');
        if (strlen($digits) === 11 && Validators::isValidCpf($digits)) {
            return ['cpf', $digits];
        }
        if (strlen($digits) === 14 && Validators::isValidCnpj($digits)) {
            return ['cnpj', $digits];
        }

        return null;
    }

    /**
     * Contato do escritório que já tem o documento, na mesma conexão do contato dado (ou na do escritório).
     *
     * @param  array{0: 'cpf'|'cnpj', 1: string}  $document
     */
    public static function contactWith(string $tenantId, array $document, ?string $connection = null): ?Contact
    {
        return Contact::on($connection)->withoutGlobalScopes()
            ->where('tenantId', $tenantId)
            ->whereNull('deletedAt')
            ->whereRaw('documents->>? = ?', [$document[0], $document[1]])
            ->orderBy('id')
            ->first();
    }

    /**
     * Grava o documento no contato, quando cabe (ver a classe). Devolve se gravou.
     *
     * @param  array{0: 'cpf'|'cnpj', 1: string}  $document
     */
    public static function fill(Contact $contact, array $document): bool
    {
        $documents = is_array($contact->documents) ? $contact->documents : [];
        if (Js::truthy($documents['cpf'] ?? null) || Js::truthy($documents['cnpj'] ?? null)) {
            return false;
        }
        // CPF numa empresa é homônimo, não a mesma parte.
        if ($document[0] === 'cpf' && $contact->kind === 'COMPANY') {
            return false;
        }
        if (self::contactWith($contact->tenantId, $document, $contact->getConnectionName())) {
            return false;
        }
        $documents[$document[0]] = $document[1];
        $contact->documents = $documents;
        if ($document[0] === 'cnpj' && $contact->kind === 'PERSON') {
            $contact->kind = 'COMPANY';
        }
        $contact->save();

        return true;
    }

    /**
     * Monitoramento: o documento de cada parte do tribunal no contato do processo de mesmo nome (sem acento, caixa ou
     * espaços extras). Nome com dois documentos diferentes no tribunal fica de fora. Roda no papel administrativo
     * (a coleta não tem o escritório no contexto). Devolve quantos contatos receberam o documento.
     */
    public static function fillMatterParties(string $tenantId, string $matterId, array $parties): int
    {
        $byName = [];
        foreach ($parties as $party) {
            if (! is_array($party) || ! ($document = self::of($party))) {
                continue;
            }
            $name = self::nameKey((string) ($party['name'] ?? ''));
            if ($name !== '') {
                $byName[$name][implode(':', $document)] = $document;
            }
        }
        if ($byName === []) {
            return 0;
        }
        $contactIds = MatterParty::admin()->where('tenantId', $tenantId)->where('matterId', $matterId)->pluck('contactId')->unique()->values()->all();
        if ($contactIds === []) {
            return 0;
        }
        $filled = 0;
        $contacts = Contact::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->whereIn('id', $contactIds)->orderBy('id')->get();
        foreach ($contacts as $contact) {
            $found = $byName[self::nameKey((string) $contact->name)] ?? [];
            if (count($found) === 1 && self::fill($contact, array_values($found)[0])) {
                $filled++;
            }
        }

        return $filled;
    }

    /** Ação do histórico que marca a parte que o monitoramento incluiu no processo (nunca é incluída de novo). */
    public const PARTY_ADDED = 'matter.courtPartyAdded';

    /**
     * Monitoramento: as partes do processo pelo que o tribunal mostra. Cada parte do tribunal é a do processo com o
     * mesmo CPF/CNPJ ou o mesmo nome (sem acento, caixa ou espaços extras); senão, a do mesmo polo, sem documento e com
     * o nome escrito de outro jeito (80% parecido). Achada, recebe o documento ({@see fill}); pela semelhança, só quando
     * não há outra parte nem outro contato parecido e a diferença é só de grafia ({@see sameSpelling}): parentes no mesmo
     * polo têm nomes parecidos, e o CPF de um não pode ir para o outro. Sem nenhuma, entra no processo com o contato do escritório que tem o documento (ou o de mesmo nome, como na importação) ou um contato
     * novo, e fica marcada no histórico do processo: removida depois pelo escritório, não volta. Roda no papel
     * administrativo (a coleta não tem o escritório no contexto).
     *
     * @return array{documented: int, added: int}
     */
    public static function syncMatterParties(string $tenantId, string $matterId, array $parties, ?string $userId): array
    {
        $result = ['documented' => 0, 'added' => 0];
        $links = MatterParty::admin()->where('tenantId', $tenantId)->where('matterId', $matterId)->get();
        $contacts = Contact::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->whereIn('id', $links->pluck('contactId')->unique()->all())->get()->keyBy('id');
        // Nomes com dois documentos diferentes no tribunal ficam de fora do preenchimento, como antes.
        $docsByName = [];
        $names = [];
        foreach ($parties as $party) {
            $key = is_array($party) ? self::nameKey((string) ($party['name'] ?? '')) : '';
            if ($key !== '') {
                $names[$key][] = self::poleOf($party);
            }
            if (is_array($party) && ($document = self::of($party))) {
                $docsByName[$key][implode(':', $document)] = true;
            }
        }
        $added = null;
        foreach ($parties as $party) {
            $name = is_array($party) ? Js::trim((string) ($party['name'] ?? '')) : '';
            if ($name === '') {
                continue;
            }
            $key = self::nameKey($name);
            $document = count($docsByName[$key] ?? []) > 1 ? null : self::of($party);
            $pole = self::poleOf($party);
            $sure = true;
            $found = self::matterContact($contacts, $key, $document);
            if (! $found) {
                [$found, $sure] = self::similarContact($contacts, $links, $names, $key, $pole);
            }
            if ($found) {
                if ($document && $sure && self::fill($found, $document)) {
                    $result['documented']++;
                }

                continue;
            }
            $mark = hash('sha256', $document ? implode(':', $document) : 'nome:'.$key);
            $added ??= AuditLog::admin()->where('tenantId', $tenantId)->where('entity', 'Matter')->where('entityId', $matterId)->where('action', self::PARTY_ADDED)
                ->get(['after'])->map(static fn ($row) => is_array($row->after) ? ($row->after['mark'] ?? null) : null)->filter()->flip()->all();
            if (isset($added[$mark])) {
                continue;
            }
            $contact = self::partyContact($tenantId, $name, $document, $userId);
            if (! $contact) {
                continue;
            }
            $role = self::partyRole($tenantId, $party);
            $link = MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $matterId, 'contactId' => $contact->id, 'roleId' => $role?->id, 'pole' => $pole]);
            $links->push($link);
            $contacts[$contact->id] = $contact;
            $added[$mark] = true;
            $result['added']++;
            app(AuditService::class)->log([
                'action' => self::PARTY_ADDED, 'entity' => 'Matter', 'entityId' => $matterId, 'tenantId' => $tenantId, 'source' => 'MONITOR',
                'after' => ['mark' => $mark, 'contactId' => $contact->id, 'name' => $contact->name, 'role' => $role?->name, 'pole' => $pole],
            ]);
        }

        return $result;
    }

    private static function poleOf(array $party): ?string
    {
        return in_array($party['pole'] ?? null, ['ACTIVE', 'PASSIVE', 'THIRD'], true) ? $party['pole'] : null;
    }

    /**
     * A parte do processo com o documento ou o nome da parte do tribunal.
     *
     * @param  Collection<string, Contact>  $contacts
     * @param  array{0: 'cpf'|'cnpj', 1: string}|null  $document
     */
    private static function matterContact($contacts, string $key, ?array $document): ?Contact
    {
        if ($document) {
            foreach ($contacts as $contact) {
                if ((is_array($contact->documents) ? ($contact->documents[$document[0]] ?? null) : null) === $document[1]) {
                    return $contact;
                }
            }
        }
        foreach ($contacts as $contact) {
            if (self::nameKey((string) $contact->name) === $key) {
                return $contact;
            }
        }

        return null;
    }

    /**
     * Grafia diferente no cadastro ("Elaine" × "Eliane"): só contato sem documento, no mesmo polo (ou sem polo), que não
     * seja, pelo nome, outra parte do tribunal nem se pareça mais com outra que ainda não está no processo. Devolve
     * também se dá para gravar o documento nele.
     *
     * @param  Collection<string, Contact>  $contacts
     * @param  Collection<int, MatterParty>  $links
     * @param  array<string, list<string|null>>  $names  partes do tribunal: nome => polos
     * @return array{0: ?Contact, 1: bool}
     */
    private static function similarContact($contacts, $links, array $names, string $key, ?string $pole): array
    {
        $samePole = static fn (?string $a, ?string $b) => ! $a || ! $b || $a === $b;
        $registered = $contacts->mapWithKeys(static fn (Contact $c) => [self::nameKey((string) $c->name) => true])->all();
        $best = null;
        $rivals = false;
        $alike = [];
        foreach ($links as $link) {
            $contact = $contacts[$link->contactId] ?? null;
            $documents = $contact && is_array($contact->documents) ? $contact->documents : [];
            if (! $contact || Js::truthy($documents['cpf'] ?? null) || Js::truthy($documents['cnpj'] ?? null) || ! $samePole($link->pole, $pole)) {
                continue;
            }
            $name = self::nameKey((string) $contact->name);
            $percent = self::similarity($name, $key);
            if ($percent < 80 || isset($names[$name])) {
                continue;
            }
            $alike[$contact->id] = true;
            $closer = false;
            foreach ($names as $other => $poles) {
                $other = (string) $other;
                if ($other === $key || ! array_filter($poles, static fn ($p) => $samePole($link->pole, $p)) || ($score = self::similarity($name, $other)) < 80) {
                    continue;
                }
                $rivals = true;
                $closer = $closer || (! isset($registered[$other]) && [$score, $other] > [$percent, $key]);
            }
            if (! $closer && (! $best || $percent > $best[1])) {
                $best = [$contact, $percent, $name];
            }
        }

        return $best ? [$best[0], ! $rivals && count($alike) === 1 && self::sameSpelling($best[2], $key)] : [null, false];
    }

    /** O nome do contato e o da parte do tribunal se parecem, mas são de pessoas diferentes (ver {@see sameSpelling}). */
    public static function lookalike(string $contactName, string $partyName): bool
    {
        [$a, $b] = [self::nameKey($contactName), self::nameKey($partyName)];

        return $a !== $b && self::similarity($a, $b) >= 80 && ! self::sameSpelling($a, $b);
    }

    private static function similarity(string $a, string $b): float
    {
        similar_text($a, $b, $percent);

        return $percent;
    }

    /**
     * Mesmo nome com outra grafia ("Luiz" × "Luis", "Elaine" × "Eliane"), e não o de um parente: a mesma quantidade de
     * palavras, cada uma igual pela pronúncia ({@see sound}). Só o sobrenome (do terceiro nome em diante, ou o último)
     * aceita também um erro de digitação, uma letra de diferença ou fora do lugar: num prenome isso é outra pessoa
     * ("Maria" × "Marta", "Carla" × "Clara"), e numa palavra curta ou com número, outra empresa.
     */
    private static function sameSpelling(string $a, string $b): bool
    {
        $words = static fn (string $name) => array_values(array_diff(
            array_filter(array_map(static fn ($w) => (string) preg_replace('/[^a-z0-9]/', '', $w), explode(' ', $name)), static fn ($w) => $w !== ''),
            ['de', 'da', 'do', 'das', 'dos', 'e', 'ltda', 'me', 'epp', 'eireli'],
        ));
        [$a, $b] = [$words($a), $words($b)];
        if (count($a) !== count($b)) {
            return false;
        }
        $surnames = max(1, min(2, count($a) - 1));
        foreach ($a as $i => $word) {
            $other = $b[$i];
            $typo = $i >= $surnames && min(strlen($word), strlen($other)) >= 5 && ! preg_match('/\d/', $word.$other)
                && str_ends_with($word, 'a') === str_ends_with($other, 'a')
                && (levenshtein($word, $other) === 1 || count_chars($word, 1) === count_chars($other, 1));
            if (self::sound($word) !== self::sound($other) && ! $typo) {
                return false;
            }
        }

        return true;
    }

    /**
     * A palavra sem as variações de grafia do mesmo nome: s/z, i/y, c/k, v/w, f/ph, g/j antes de e/i, m/n no fim, h e c
     * mudos ("Thiago", "Victor"), consoante dobrada e "ai"/"ia" ("Elaine" × "Eliane"). Outra troca de letras vizinhas
     * não conta: "Maíra" e "Maria" são nomes diferentes.
     */
    private static function sound(string $word): string
    {
        $word = str_replace('ph', 'f', strtr($word, 'zykw', 'sicv'));
        $word = (string) preg_replace(
            ['/chr/', '/(?<![cln])h/', '/ct/', '/g(?=[ei])/', '/m$/', '/([b-df-hj-np-tv])\1+/'],
            ['cr', '', 't', 'j', 'n', '$1'],
            $word,
        );

        return str_replace('ai', 'ia', $word);
    }

    /**
     * Contato da parte que entra no processo, pelo critério da importação: o que já tem o documento; senão o de mesmo
     * nome sem documento (recebe o do tribunal); senão um contato novo.
     *
     * @param  array{0: 'cpf'|'cnpj', 1: string}|null  $document
     */
    private static function partyContact(string $tenantId, string $name, ?array $document, ?string $userId): ?Contact
    {
        $contact = $document ? self::contactWith($tenantId, $document, 'admin') : null;
        if ($contact) {
            return $contact;
        }
        $named = Contact::admin()->where('tenantId', $tenantId)->where('name', 'ilike', Db::likeEscape($name))->whereNull('deletedAt')->orderBy('id')->first();
        if ($named) {
            $documents = is_array($named->documents) ? $named->documents : [];
            if (! $document) {
                return $named;
            }
            if (! Js::truthy($documents['cpf'] ?? null) && ! Js::truthy($documents['cnpj'] ?? null)) {
                self::fill($named, $document);

                return $named;
            }
        }
        if (! $userId) {
            return null;
        }

        return Contact::admin()->create([
            'tenantId' => $tenantId,
            'kind' => $document && $document[0] === 'cnpj' ? 'COMPANY' : 'PERSON',
            'name' => $name,
            ...($document ? ['documents' => [$document[0] => $document[1]]] : []),
            'createdById' => $userId,
        ]);
    }

    /** Qualificação da parte (a do tribunal, se o escritório a tem no mesmo polo; senão Autor, Réu ou Terceiro interessado). */
    private static function partyRole(string $tenantId, array $party): ?StakeholderRole
    {
        $ofOffice = static fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenantId);
        $pole = ($party['pole'] ?? null) === 'THIRD' ? null : ($party['pole'] ?? null);
        $role = Js::truthy($party['role'] ?? null) ? StakeholderRole::admin()->where('name', 'ilike', Db::likeEscape($party['role']))->where($ofOffice)->first() : null;
        if ($role && Matters::matterPartyPole($role->name) === $pole) {
            return $role;
        }
        $name = ($party['pole'] ?? null) === 'ACTIVE' ? 'Autor' : (($party['pole'] ?? null) === 'PASSIVE' ? 'Réu' : 'Terceiro interessado');

        return StakeholderRole::admin()->where('name', 'ilike', Db::likeEscape($name))->where($ofOffice)->orderBy('tenantId')->first();
    }

    /** "  José  da SILVA " → "jose da silva". */
    public static function nameKey(string $name): string
    {
        return (string) Str::of($name)->ascii()->lower()->squish();
    }
}
