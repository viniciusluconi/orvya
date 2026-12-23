<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\SheetReader;
use App\Models\Contact;
use App\Models\Matter;
use Throwable;

/**
 * Importação de processos para quem migra de outro sistema: uma planilha (CSV ou XLSX) com os números CNJ e, se houver,
 * o cliente de cada um. Cada número vira um processo judicial do escritório, com quem importou como responsável, e é
 * vinculado ao tribunal (a busca existente traz classe, assunto, juízo, partes e andamentos). Sem vaga de
 * monitoramento no plano, o processo fica cadastrado e o vínculo fica para depois.
 */
class MatterImport
{
    /** Campos da planilha e os nomes de cabeçalho aceitos para cada um. */
    public const FIELDS = [
        'cnj' => ['numero_cnj', 'número cnj', 'cnj', 'processo', 'numero', 'número', 'número do processo'],
        'client' => ['cliente', 'nome do cliente', 'cliente_nome'],
        'document' => ['cpf_cnpj', 'cpf/cnpj', 'cpf', 'cnpj', 'documento do cliente', 'documento'],
        'title' => ['titulo', 'título', 'apelido', 'nome do processo'],
    ];

    public function __construct(private MatterWrites $writes, private MatterMonitoring $monitoring, private MatterAccess $access, private AuditService $audit) {}

    public function preview(?UploadFile $file): array
    {
        $sheet = SheetReader::read($file, 'processos');

        return [
            'header' => $sheet['header'],
            'rows' => array_map(static fn ($r) => $r['cells'], array_slice($sheet['rows'], 0, 5)),
            'total' => count($sheet['rows']),
            'mapping' => (object) SheetReader::columns($sheet['header'], self::FIELDS, null),
        ];
    }

    /**
     * @param  array<string, mixed>|null  $mapping  campo → coluna, do passo de mapeamento
     * @return array{created: int, monitored: int, errors: list<array{line: int, message: string}>, warnings: list<array{line: int, message: string}>, rejectedCsv: string}
     */
    public function import(?UploadFile $file, ?array $mapping = null): array
    {
        $sheet = SheetReader::read($file, 'processos');
        $cols = SheetReader::columns($sheet['header'], self::FIELDS, $mapping);
        if (! isset($cols['cnj'])) {
            throw Errors::field('file', $mapping === null ? 'Cabeçalho inválido. Use: numero_cnj,cliente,cpf_cnpj' : 'Escolha a coluna do número CNJ.');
        }
        $errors = [];
        $warnings = [];
        $created = 0;
        $monitored = 0;
        $seen = [];
        foreach ($sheet['rows'] as ['cells' => $cells, 'line' => $line]) {
            $get = static fn (string $field) => isset($cols[$field]) ? Js::trim((string) ($cells[$cols[$field]] ?? '')) : '';
            $cnj = Validators::onlyDigits($get('cnj'));
            if ($cnj === '') {
                $errors[] = ['line' => $line, 'message' => 'Número CNJ obrigatório'];

                continue;
            }
            if (! Validators::isValidCnj($cnj)) {
                $errors[] = ['line' => $line, 'message' => 'Número CNJ inválido'];

                continue;
            }
            if (isset($seen[$cnj])) {
                $errors[] = ['line' => $line, 'message' => "Número repetido na planilha (linha {$seen[$cnj]})"];

                continue;
            }
            $seen[$cnj] = $line;
            $existing = Matter::query()->where('cnjNumber', $cnj)->whereNull('deletedAt');
            if ((clone $existing)->exists()) {
                // Processo que a pessoa não vê: recusa sem dizer que ele existe nem mostrar a ficha.
                $record = $existing->where($this->access->visibilityWhere())->value('recordNumber');
                $errors[] = ['line' => $line, 'message' => $record === null
                    ? 'Não foi possível cadastrar este processo. Fale com a coordenação do escritório.'
                    : 'Processo já cadastrado (ficha '.Matters::formatMatterRecordNumber($record).')'];

                continue;
            }
            $document = Validators::cleanCpfCnpj($get('document'));
            if ($document !== '' && ! (strlen($document) === 11 && Validators::isValidCpf($document)) && ! (strlen($document) === 14 && Validators::isValidCnpj($document))) {
                $errors[] = ['line' => $line, 'message' => 'CPF/CNPJ do cliente inválido'];

                continue;
            }
            $party = $this->client($get('client'), $document);
            try {
                $saved = $this->writes->create([
                    'type' => 'LAWSUIT',
                    'title' => mb_substr($get('title') !== '' ? $get('title') : ($party['label'] ?? Validators::formatCnj($cnj)), 0, 200),
                    'cnjNumber' => $cnj, 'courtId' => null, 'instance' => 'FIRST', 'courtDivision' => null, 'actionType' => null,
                    'tribunalUrl' => null, 'subject' => null, 'notes' => null, 'distributedAt' => null,
                    'responsibleId' => Ctx::userId(), 'responsibleTeamId' => null, 'visibility' => 'PUBLIC', 'teamId' => null,
                    'parties' => $party ? [array_diff_key($party, ['label' => true]) + ['isClient' => true, 'isMainClient' => true, 'roleId' => null]] : [],
                ]);
            } catch (Throwable $e) {
                $errors[] = ['line' => $line, 'message' => $e instanceof AppError ? $e->getMessage() : 'Não foi possível cadastrar o processo'];

                continue;
            }
            $created++;
            // A busca nos tribunais é a do monitoramento: o vínculo traz os dados e os andamentos do processo.
            try {
                $this->monitoring->linkCourt($saved['id']);
                $monitored++;
            } catch (AppError $e) {
                $warnings[] = ['line' => $line, 'message' => 'Cadastrado sem vínculo com o tribunal: '.$e->getMessage()];
            }
        }
        $this->audit->log(['action' => 'matter.import', 'entity' => 'Matter', 'after' => ['created' => $created, 'monitored' => $monitored, 'errors' => count($errors), 'file' => $file?->originalname, 'format' => $sheet['format']]]);
        $rejected = array_flip(array_column($errors, 'line'));
        $rejectedCells = array_values(array_map(static fn ($r) => $r['cells'], array_filter($sheet['rows'], static fn ($r) => isset($rejected[$r['line']]))));

        return [
            'created' => $created, 'monitored' => $monitored, 'errors' => $errors, 'warnings' => $warnings,
            'rejectedCsv' => $errors !== [] ? SheetReader::toCsv($sheet['header'], $rejectedCells) : '',
        ];
    }

    /**
     * Cliente da linha: o contato com o mesmo CPF/CNPJ, ou com o mesmo nome (sem documento que conflite); sem nenhum dos
     * dois, um contato novo com o nome (e o documento) da planilha.
     *
     * @return array{contactId: string, label: string}|null
     */
    private function client(string $name, string $document): ?array
    {
        if ($document !== '') {
            $found = Contact::query()->whereNull('deletedAt')->where(static fn ($q) => $q->whereRaw("documents->>'cpf' = ?", [$document])->orWhereRaw("documents->>'cnpj' = ?", [$document]))
                ->orderBy('createdAt')->first(['id', 'name']);
            if ($found) {
                return ['contactId' => $found->id, 'label' => $found->name];
            }
        }
        if ($name === '') {
            return null;
        }
        $byName = Contact::query()->whereNull('deletedAt')->whereRaw('f_unaccent(lower(trim(name))) = f_unaccent(lower(trim(?)))', [$name]);
        if ($document !== '') {
            // Com documento na planilha, o homônimo só serve se não tiver CPF/CNPJ: com outro documento, é outra pessoa.
            $byName->whereRaw("coalesce(documents->>'cpf', '') = ''")->whereRaw("coalesce(documents->>'cnpj', '') = ''");
        }
        $found = $byName->orderBy('createdAt')->first(['id', 'name']);
        if ($found) {
            return ['contactId' => $found->id, 'label' => $found->name];
        }

        $documents = $document === '' ? [] : [strlen($document) === 14 ? 'cnpj' : 'cpf' => $document];
        $contact = Contact::query()->create([
            'tenantId' => Ctx::tenantId(), 'kind' => strlen($document) === 14 ? 'COMPANY' : 'PERSON', 'name' => mb_substr($name, 0, 200),
            'isClient' => true, 'documents' => Js::obj($documents), 'createdById' => Ctx::userId(),
        ]);

        return ['contactId' => $contact->id, 'label' => $contact->name];
    }
}
