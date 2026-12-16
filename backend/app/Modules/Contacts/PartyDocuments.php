<?php

namespace App\Modules\Contacts;

use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\MatterParty;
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
     * Documento válido de uma parte vinda do motor (`document`, só dígitos).
     *
     * @return array{0: 'cpf'|'cnpj', 1: string}|null
     */
    public static function of(array $party): ?array
    {
        $digits = Validators::onlyDigits(is_string($party['document'] ?? null) ? $party['document'] : '');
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

    /** "  José  da SILVA " → "jose da silva". */
    public static function nameKey(string $name): string
    {
        return (string) Str::of($name)->ascii()->lower()->squish();
    }
}
