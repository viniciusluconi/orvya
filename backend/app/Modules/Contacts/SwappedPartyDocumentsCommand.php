<?php

namespace App\Modules\Contacts;

use App\Models\Contact;
use App\Models\LawsuitMonitor;
use App\Models\Tenant;
use App\Modules\Matters\CourtLink;
use Illuminate\Console\Command;

/**
 * Conta os contatos com o CPF/CNPJ de outra parte de nome parecido, que o monitoramento gravava até a versão 2.15.0. A
 * prova vem das partes guardadas nas buscas de processos: ali o documento é de quem tem nome parecido com o do contato,
 * e não só escrito de outro jeito. Processo que nunca passou por uma busca não tem essa prova e fica de fora. Só lê:
 * corrigir o cadastro é decisão do dono.
 *
 *   php artisan orvya:cpf-de-outra-parte           quantos contatos
 *   php artisan orvya:cpf-de-outra-parte --lista   lista também os nomes (dado pessoal)
 */
class SwappedPartyDocumentsCommand extends Command
{
    protected $signature = 'orvya:cpf-de-outra-parte
        {--lista : Mostra o contato e o nome que o tribunal dá ao documento (dado pessoal)}
        {--escritorio= : Só o escritório com este ID}';

    protected $description = 'Conta os contatos com o CPF/CNPJ de outra parte de nome parecido (só leitura)';

    public function handle(): int
    {
        $rows = [];
        $offices = 0;
        $sure = 0;
        $tenants = Tenant::admin()->whereNull('deletedAt')->when($this->option('escritorio') ?: null, static fn ($q, $id) => $q->where('id', $id))->orderBy('id')->pluck('id');
        foreach ($tenants as $tenantId) {
            [$owners, $documents] = self::courtParties($tenantId);
            $found = [];
            foreach (array_chunk(array_keys($owners), 500) as $chunk) {
                $keys = array_map(strval(...), $chunk);
                $contacts = Contact::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')
                    ->where(static fn ($q) => $q->whereIn('documents->cpf', $keys)->orWhereIn('documents->cnpj', $keys))->get(['id', 'name', 'documents']);
                foreach ($contacts as $contact) {
                    $document = (string) (($contact->documents['cpf'] ?? null) ?: ($contact->documents['cnpj'] ?? ''));
                    $names = array_keys($owners[$document] ?? []);
                    $others = array_filter($names, static fn ($name) => PartyDocuments::lookalike($contact->name, (string) $name));
                    if ($names === [] || count($others) !== count($names)) {
                        continue;
                    }
                    // O tribunal também mostra o contato, com outro documento: não há dúvida.
                    $own = array_diff(array_keys($documents[PartyDocuments::nameKey($contact->name)] ?? []), [$document]) !== [];
                    $sure += (int) $own;
                    $found[$contact->id] = [$tenantId, $contact->id, $contact->name, implode('; ', $names), $own ? 'sim' : 'não'];
                }
            }
            $offices += (int) ($found !== []);
            $rows = [...$rows, ...array_values($found)];
        }
        if ($this->option('lista') && $rows !== []) {
            $this->table(['Escritório', 'Contato', 'Nome no cadastro', 'Dono do documento no tribunal', 'Tem outro documento no tribunal'], $rows);
        }
        $this->table(['Situação', 'Quantidade'], [
            ['Escritórios', $offices],
            ['Contatos com o documento de um nome parecido', count($rows)],
            ['Desses, com outro documento no tribunal', $sure],
        ]);
        $this->info('Nada foi gravado.');

        return self::SUCCESS;
    }

    /**
     * Partes com CPF/CNPJ nas buscas guardadas do escritório.
     *
     * @return array{0: array<string, array<string, true>>, 1: array<string, array<string, true>>} documento => nomes, e nome => documentos
     */
    private static function courtParties(string $tenantId): array
    {
        $owners = [];
        $documents = [];
        foreach (LawsuitMonitor::admin()->where('tenantId', $tenantId)->whereNotNull('result')->select(['id', 'result'])->lazyById(20, 'id') as $search) {
            foreach (CourtLink::monitorResults($search->result) as $item) {
                foreach (is_array($item['parties'] ?? null) ? $item['parties'] : [] as $party) {
                    $name = is_array($party) ? PartyDocuments::nameKey((string) ($party['name'] ?? '')) : '';
                    if ($name !== '' && ($document = PartyDocuments::of($party))) {
                        $owners[$document[1]][$name] = true;
                        $documents[$name][$document[1]] = true;
                    }
                }
            }
        }

        return [$owners, $documents];
    }
}
