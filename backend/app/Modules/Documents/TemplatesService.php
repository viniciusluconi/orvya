<?php

namespace App\Modules\Documents;

use App\Core\Context\Ctx;
use App\Core\Database\Casts\JsonValue;
use App\Core\Errors\Errors;
use App\Core\Http\Http;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Core\Shared\DocumentVariables;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Sanitize;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\DocumentTemplate;
use App\Models\Matter;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Office\OfficeLogo;
use App\Modules\Tenants\PlanLimitsService;
use Aws\S3\Exception\S3Exception;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/** Modelos de documento: HTML com `{{grupo.campo}}` e arquivos .docx com `${Variavel}` (templates.service.ts). */
class TemplatesService
{
    private const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

    private const MARITAL = [
        'SINGLE' => 'solteiro(a)', 'MARRIED' => 'casado(a)', 'DIVORCED' => 'divorciado(a)', 'WIDOWED' => 'viúvo(a)', 'SEPARATED' => 'separado(a)',
        'STABLE_UNION' => 'em união estável', 'SOLTEIRO' => 'solteiro(a)', 'CASADO' => 'casado(a)', 'DIVORCIADO' => 'divorciado(a)', 'VIUVO' => 'viúvo(a)',
    ];

    private const BLANK = '____________________';

    /** Mesmo que `\s` do JavaScript. */
    private const JS_SPACE = '\s\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}';

    public function __construct(
        private AuditService $audit,
        private StorageService $storage,
        private PlanLimitsService $limits,
        private DocumentEngine $engine,
    ) {}

    private static function escapeHtml(string $s): string
    {
        return str_replace(['&', '<', '>', '"'], ['&amp;', '&lt;', '&gt;', '&quot;'], $s);
    }

    /** Endereço (JSON de contato/escritório) em uma linha. */
    public static function formatAddress(mixed $a): string
    {
        if (is_object($a)) {
            $a = (array) $a;
        }
        if (! is_array($a)) {
            return '';
        }
        $zip = $a['zipCode'] ?? $a['zip'] ?? $a['cep'] ?? null;
        $parts = [
            implode(', ', array_filter([$a['street'] ?? null, $a['number'] ?? null], Js::truthy(...))),
            $a['complement'] ?? null,
            $a['district'] ?? null,
            implode('/', array_filter([$a['city'] ?? null, $a['state'] ?? null], Js::truthy(...))),
            Js::truthy($zip) ? "CEP $zip" : null,
        ];

        return implode(', ', array_filter($parts, static fn ($x) => Js::truthy($x) && Js::trim((string) $x) !== ''));
    }

    /** Data de hoje (America/Sao_Paulo) em dd/mm/aaaa e por extenso. @return array{short: string, long: string} */
    public static function todayParts(?Carbon $now = null): array
    {
        [$y, $m, $d] = explode('-', ($now ?? Carbon::now())->copy()->setTimezone('America/Sao_Paulo')->format('Y-m-d'));

        return ['short' => "$d/$m/$y", 'long' => ((int) $d).' de '.self::MONTHS[((int) $m) - 1]." de $y"];
    }

    private function assertAdmin(): void
    {
        if (! Permissions::can(Ctx::member(), 'admin.access')) {
            throw Errors::forbidden('Somente administradores podem gerenciar modelos de documento.');
        }
    }

    /** O `update` do Prisma sempre grava e renova `updatedAt`, mesmo quando os valores não mudam. */
    private static function persist(DocumentTemplate $template, array $data): void
    {
        $template->fill($data);
        $template->setUpdatedAt(Carbon::now());
        $template->save();
    }

    public function list(): array
    {
        $rows = DocumentTemplate::query()->orderBy('position')->orderBy('title')->orderBy('id')->get();
        $authorIds = array_values(array_unique(array_filter($rows->pluck('authorId')->all(), Js::truthy(...))));
        $names = $authorIds !== [] ? User::admin()->whereIn('id', $authorIds)->pluck('name', 'id')->all() : [];

        return $rows->map(static fn (DocumentTemplate $r) => $r->toArray() + ['authorName' => Js::truthy($r->authorId) ? ($names[$r->authorId] ?? null) : 'Orvya'])->all();
    }

    public function get(string $id): DocumentTemplate
    {
        $template = DocumentTemplate::query()->where('id', $id)->first();
        if (! $template) {
            throw Errors::notFound('Modelo não encontrado.');
        }

        return $template;
    }

    public function create(array $input): DocumentTemplate
    {
        $this->assertAdmin();
        $template = DocumentTemplate::query()->create(['tenantId' => Ctx::tenantId(), 'title' => $input['title'], 'contentHtml' => Sanitize::cleanHtml($input['contentHtml']), 'authorId' => Ctx::userId()]);
        $this->audit->log(['action' => 'documentTemplate.create', 'entity' => 'DocumentTemplate', 'entityId' => $template->id, 'after' => ['title' => $template->title]]);

        return $template;
    }

    public function update(string $id, array $input): DocumentTemplate
    {
        $this->assertAdmin();
        $template = $this->get($id);
        $previous = $template->title;
        self::persist($template, ['title' => $input['title'], 'contentHtml' => Sanitize::cleanHtml($input['contentHtml'])]);
        $this->audit->log(['action' => 'documentTemplate.update', 'entity' => 'DocumentTemplate', 'entityId' => $id, 'before' => ['title' => $previous], 'after' => ['title' => $template->title]]);

        return $template;
    }

    public function remove(string $id): void
    {
        $this->assertAdmin();
        $before = $this->get($id);
        if (! DocumentTemplate::query()->where('id', $id)->delete()) {
            throw (new ModelNotFoundException)->setModel(DocumentTemplate::class, [$id]);
        }
        if (Js::truthy($before->storageKey)) {
            $this->discard($before->storageKey);
        }
        if ($before->sizeBytes) {
            $this->limits->addStorage(-$before->sizeBytes);
        }
        $this->audit->log(['action' => 'documentTemplate.delete', 'entity' => 'DocumentTemplate', 'entityId' => $id, 'before' => ['title' => $before->title]]);
    }

    /** Falha ao apagar o objeto não interrompe a operação. */
    private function discard(string $key): void
    {
        try {
            $this->storage->remove($key);
        } catch (Throwable) {
        }
    }

    public function inspect(?UploadFile $file): array
    {
        $this->assertAdmin();
        if (! $file || ! preg_match('/\.docx$/iD', $file->originalname) || $file->size > 10 * 1024 * 1024) {
            throw Errors::field('file', 'Selecione um arquivo .docx de até 10 MB');
        }
        $result = $this->engine->inspectDocx($file->buffer);
        if (count($result['custom']) > 30) {
            throw Errors::field('file', 'O modelo tem mais de 30 variáveis próprias');
        }

        return $result;
    }

    /** Arquivo .docx do modelo; se ele sumiu do armazenamento, responde com erro de regra em vez de 500. */
    private function docx(string $storageKey): string
    {
        try {
            return $this->storage->getBuffer($storageKey);
        } catch (S3Exception $error) {
            if ($error->getStatusCode() === 404) {
                throw Errors::rule('TEMPLATE_FILE_MISSING', 'O arquivo Word deste modelo não foi encontrado. Envie o arquivo .docx novamente em Modelos.');
            }
            throw $error;
        }
    }

    public function saveDocx(array $input, ?UploadFile $file = null, ?string $id = null): DocumentTemplate
    {
        $this->assertAdmin();
        $previous = $id !== null ? $this->get($id) : null;
        if (! $file && ! Js::truthy($previous?->storageKey)) {
            throw Errors::field('file', 'Selecione um arquivo .docx');
        }
        $bytes = $file ? $file->buffer : $this->docx($previous->storageKey);
        $inspected = $this->inspect($file ?? new UploadFile($bytes, Js::truthy($previous->sourceName) ? $previous->sourceName : 'modelo.docx', Http::DOCX, strlen($bytes)));
        $labels = array_column($input['customVariables'], 'label', 'name');
        $customVariables = [];
        foreach ($inspected['custom'] as $name) {
            if (! Js::truthy($labels[$name] ?? null)) {
                throw Errors::field('customVariables', 'Dê um título a cada variável própria do arquivo');
            }
            $customVariables[] = ['name' => $name, 'label' => $labels[$name]];
        }
        $size = strlen($bytes);
        $growth = $size - ($previous?->sizeBytes ?? 0);
        $this->limits->reserveStorage($growth);
        $key = $file ? $this->storage->key(Ctx::tenantId(), 'document-templates', 'modelo.docx') : $previous->storageKey;
        try {
            if ($file) {
                $this->storage->put($key, $bytes, Http::DOCX);
            }
            $data = ['title' => $input['title'], 'fileName' => $input['fileName'], 'storageKey' => $key, 'sourceName' => $file ? Files::fixFileName($file->originalname) : $previous->sourceName, 'sizeBytes' => $size];
            if ($id !== null) {
                // Compare-and-set no arquivo lido: outra gravação pode ter trocado (e removido) esse arquivo no intervalo.
                $count = DocumentTemplate::query()->where('id', $id)->where('storageKey', $previous->storageKey)->update($data + ['customVariables' => JsonValue::encode($customVariables)]);
                if ($count === 0) {
                    throw (new ModelNotFoundException)->setModel(DocumentTemplate::class, [$id]);
                }
                $saved = $this->get($id);
            } else {
                $saved = DocumentTemplate::query()->create($data + ['customVariables' => $customVariables, 'tenantId' => Ctx::tenantId(), 'authorId' => Ctx::userId()]);
            }
        } catch (Throwable $error) {
            if ($file) {
                $this->discard($key);
            }
            if ($growth > 0) {
                $this->limits->addStorage(-$growth);
            }
            if ($error instanceof ModelNotFoundException && $id !== null) {
                throw Errors::conflict('TEMPLATE_CHANGED', 'O modelo foi alterado por outra pessoa. Recarregue e tente novamente.');
            }
            throw $error;
        }
        if ($growth < 0) {
            $this->limits->addStorage($growth);
        }
        if ($file && Js::truthy($previous?->storageKey)) {
            $this->discard($previous->storageKey);
        }
        $this->audit->log(['action' => $id !== null ? 'documentTemplate.update' : 'documentTemplate.create', 'entity' => 'DocumentTemplate', 'entityId' => $saved->id, 'after' => ['title' => $saved->title]]);

        return $saved;
    }

    public function download(string $id): Response
    {
        $template = $this->get($id);
        $bytes = Js::truthy($template->storageKey) ? $this->docx($template->storageKey) : $this->engine->htmlToDocx($template->contentHtml, $template->title);
        $name = Js::truthy($template->sourceName) ? $template->sourceName : preg_replace('/[\\\\\/:*?"<>|]/u', '_', $template->title).'.docx';

        return Http::sendFile($bytes, $name, Http::DOCX);
    }

    public function duplicate(string $id): DocumentTemplate
    {
        $this->assertAdmin();
        $template = $this->get($id);
        $title = mb_substr($template->title, 0, 190).' (cópia)';
        if (! Js::truthy($template->storageKey)) {
            return $this->create(['title' => $title, 'contentHtml' => $template->contentHtml]);
        }
        $buffer = $this->docx($template->storageKey);

        return $this->saveDocx(
            ['title' => $title, 'fileName' => $template->fileName, 'customVariables' => DocumentVariables::readCustomVariables($template->customVariables)],
            new UploadFile($buffer, Js::truthy($template->sourceName) ? $template->sourceName : 'modelo.docx', Http::DOCX, strlen($buffer)),
        );
    }

    /** @param list<string> $ids */
    public function reorder(array $ids): array
    {
        $this->assertAdmin();
        $rows = DocumentTemplate::query()->pluck('id')->all();
        if (count(array_unique($ids)) !== count($ids) || count($ids) !== count($rows) || array_diff($rows, $ids) !== []) {
            throw Errors::field('ids', 'A lista mudou. Atualize os modelos e tente novamente.');
        }
        foreach ($ids as $position => $id) {
            self::persist(DocumentTemplate::query()->findOrFail($id), ['position' => $position]);
        }

        return ['ok' => true];
    }

    public function previewTitle(array $input): array
    {
        $template = $this->get($input['templateId']);
        $values = DocxValues::docxValues($input + ['clientId' => $input['contactId'] ?? null]);
        $title = mb_substr(DocumentVariables::resolveTitleVariables(Js::truthy($template->fileName) ? $template->fileName : $template->title, $values), 0, 500);

        return ['title' => $title !== '' ? $title : $template->title];
    }

    /**
     * Variáveis da lista do Orvya que o modelo usa e que vão sair em branco, por falta do dado no cadastro ou do vínculo.
     *
     * @return list<array{name: string, group: string, label: string}>
     */
    public function missing(array $input): array
    {
        $template = $this->get($input['templateId']);
        $context = $input + ['clientId' => $input['contactId'] ?? null];
        if (! Js::truthy($template->storageKey)) {
            return self::missingHtml($template->contentHtml, $this->values($context));
        }

        return $this->missingDocx($this->docx($template->storageKey), DocxValues::docxValues($context), null);
    }

    /**
     * `$custom` é a lista das variáveis próprias do modelo; nula, elas ficam de fora (a janela já as pede uma a uma).
     *
     * @param  array<string, string>  $values
     * @param  list<array{name: string, label: string}>|null  $custom
     * @return list<array{name: string, group: string, label: string}>
     */
    private function missingDocx(string $source, array $values, ?array $custom): array
    {
        $known = [];
        foreach (DocumentVariables::DOCUMENT_VARIABLE_GROUPS as $group) {
            foreach ($group['variables'] as $variable) {
                $known[$variable['name']] = ['name' => $variable['name'], 'group' => $group['title'], 'label' => $variable['label']];
            }
        }
        foreach ($custom ?? [] as $variable) {
            $known[$variable['name']] = ['name' => $variable['name'], 'group' => 'Variáveis do modelo', 'label' => $variable['label']];
        }
        $used = array_filter($this->engine->inspectDocx($source)['variables'], static fn (string $name) => isset($known[$name]) && Js::trim($values[$name] ?? '') === '');
        if (in_array(DocumentVariables::LOGO_VARIABLE, $used, true) && $this->officeLogo() !== null) {
            $used = array_diff($used, [DocumentVariables::LOGO_VARIABLE]);
        }

        return array_values(array_map(static fn (string $name) => $known[$name], $used));
    }

    /**
     * @param  array<string, string>  $values
     * @return list<array{name: string, group: string, label: string}>
     */
    private static function missingHtml(string $html, array $values): array
    {
        preg_match_all(self::htmlToken(), $html, $matches);
        $used = array_fill_keys(array_map(static fn (string $key) => mb_strtolower($key, 'UTF-8'), $matches[1]), true);
        $missing = [];
        foreach (Schemas::TEMPLATE_VARIABLES as $group) {
            foreach ($group['items'] as $item) {
                if (isset($used[$item['key']]) && Js::trim($values[$item['key']] ?? '') === '') {
                    $missing[] = ['name' => $item['key'], 'group' => $group['group'], 'label' => $item['label']];
                }
            }
        }

        return $missing;
    }

    /** `{{grupo.campo}}` dos modelos do editor de texto. */
    private static function htmlToken(): string
    {
        return '/\{\{['.self::JS_SPACE.']*([a-z_]+\.[a-z_]+)['.self::JS_SPACE.']*\}\}/iu';
    }

    /** @return array{buffer: string, title: string, fileName: string, mimeType: string, missing: list<array{name: string, group: string, label: string}>} */
    public function generate(array $input): array
    {
        $template = $this->get($input['templateId']);
        $context = $input + ['clientId' => $input['contactId'] ?? null];
        $values = DocxValues::docxValues($context);
        $customValues = (array) $input['customValues'];
        $custom = DocumentVariables::readCustomVariables($template->customVariables);
        foreach ($custom as ['name' => $name]) {
            $values[$name] = array_key_exists($name, $customValues) ? $customValues[$name] : '';
        }
        $title = mb_substr(DocumentVariables::resolveTitleVariables($input['title'], $values), 0, 500);
        if ($title === '') {
            $title = $template->title;
        }
        $pdf = $input['format'] === 'PDF';
        // O modelo é do escritório: os campos que ele deixa para completar no Word ("[informar]", "mov. XX") vão como
        // estão. A trava de documento limpo (CleanDocument) vale só para a peça que o Assistente escreve. Metadados do
        // arquivo limpos, com o escritório como autor.
        $author = DocumentsService::officeName();
        if (Js::truthy($template->storageKey)) {
            $source = $this->docx($template->storageKey);
            $missing = $this->missingDocx($source, $values, $custom);
            $buffer = CleanDocument::cleanDocx($this->engine->fillDocx($source, $values, $this->officeLogo()), $author);
            if ($pdf) {
                $buffer = $this->engine->docxToPdf($buffer);
            }
        } else {
            $missing = self::missingHtml($template->contentHtml, $this->values($context));
            $html = $this->renderHtml($template->contentHtml, $context);
            $buffer = $pdf ? $this->engine->htmlToPdf($html, '') : CleanDocument::cleanDocx($this->engine->htmlToDocx($html, ''), $author);
        }
        $base = preg_replace('/[\\\\\/:*?"<>|]/u', '_', (string) preg_replace('/\.(docx|pdf)$/iDu', '', $title));

        return ['buffer' => $buffer, 'title' => $title, 'fileName' => $base.'.'.strtolower($input['format']), 'mimeType' => $pdf ? Http::PDF : Http::DOCX, 'missing' => $missing];
    }

    /**
     * Logotipo do escritório para ${Logo_escritório}. Vai em toda geração de modelo em Word (o serviço só o usa se o
     * modelo tiver a variável, que pode vir partida em trechos do Word). Falha ao ler o arquivo deixa a variável em
     * branco, sem impedir o documento.
     *
     * @return array{bytes: string, extension: 'png'|'jpeg'|'gif'}|null
     */
    public function officeLogo(): ?array
    {
        $key = Tenant::admin()->where('id', Ctx::tenantId())->value('logoKey');
        if (! Js::truthy($key)) {
            return null;
        }
        try {
            $bytes = $this->storage->getBuffer($key);
        } catch (Throwable $e) {
            Log::warning('Logotipo do escritório '.Ctx::tenantId().' indisponível ao gerar documento: '.$e->getMessage());

            return null;
        }
        $extension = OfficeLogo::format($bytes);

        return $extension === null ? null : ['bytes' => $bytes, 'extension' => $extension];
    }

    public function variables(): array
    {
        return Schemas::TEMPLATE_VARIABLES;
    }

    private static function documentNumber(array $docs, string $key): mixed
    {
        $value = $docs[$key] ?? null;

        return is_string($value) ? $value : (is_array($value) ? ($value['number'] ?? null) : null);
    }

    /**
     * Valores das variáveis para o contexto (cliente, processo/caso/atendimento, escritório e datas).
     *
     * @param  array{clientId?: ?string, matterId?: ?string, consultationId?: ?string}  $ctx
     * @return array<string, string>
     */
    public function values(array $ctx): array
    {
        $member = Ctx::member();
        $clientId = $ctx['clientId'] ?? null;
        $matterId = $ctx['matterId'] ?? null;
        $consultationId = $ctx['consultationId'] ?? null;
        $client = Js::truthy($clientId) ? Contact::query()->where('id', $clientId)->whereNull('deletedAt')->first() : null;
        $matter = Js::truthy($matterId) ? Matter::query()->where('id', $matterId)->where(ActivityUtils::visibleMatterWhere($member))->first() : null;
        $consultation = Js::truthy($consultationId) ? Consultation::query()->where('id', $consultationId)->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($member))->first() : null;
        $tenant = Tenant::admin()->find(Ctx::tenantId());
        if (Js::truthy($clientId) && ! $client) {
            throw Errors::field('clientId', 'Cliente não encontrado');
        }
        if (Js::truthy($matterId) && ! $matter) {
            throw Errors::field('matterId', 'Processo ou caso não encontrado');
        }
        if (Js::truthy($consultationId) && ! $consultation) {
            throw Errors::field('consultationId', 'Atendimento não encontrado');
        }
        $docs = (array) ($client?->documents ?? []);
        $addresses = is_array($client?->addresses) ? $client->addresses : [];
        $officeAddress = $tenant?->address;
        $office = (array) ($officeAddress ?? []);
        $today = self::todayParts();
        $cpf = self::documentNumber($docs, 'cpf');
        $cnpj = self::documentNumber($docs, 'cnpj');
        $marital = $client?->maritalStatus;

        return [
            'cliente.nome' => $client?->name ?? '',
            'cliente.cpf' => Js::truthy($cpf) ? Validators::formatCpfCnpj((string) $cpf) : '',
            'cliente.cnpj' => Js::truthy($cnpj) ? Validators::formatCpfCnpj((string) $cnpj) : '',
            'cliente.endereco' => self::formatAddress($addresses[0] ?? null),
            'cliente.nacionalidade' => $client?->nationality ?? '',
            'cliente.estado_civil' => Js::truthy($marital) ? (self::MARITAL[mb_strtoupper($marital, 'UTF-8')] ?? $marital) : '',
            'cliente.profissao' => $client?->profession ?? '',
            'escritorio.nome' => $tenant?->name ?? '',
            'escritorio.documento' => Js::truthy($tenant?->document) ? Validators::formatCpfCnpj($tenant->document) : '',
            'escritorio.oab' => $tenant?->oabNumber ?? '',
            'escritorio.endereco' => self::formatAddress($officeAddress),
            'escritorio.cidade' => (string) ($office['city'] ?? ''),
            'processo.titulo' => $matter?->title ?? $consultation?->subject ?? '',
            'processo.numero' => Js::truthy($matter?->cnjNumber) ? Validators::formatCnj($matter->cnjNumber) : '',
            'data.hoje' => $today['short'],
            'data.hoje_extenso' => $today['long'],
        ];
    }

    /** Substitui `{{variavel}}` pelos valores (escapados); variáveis sem valor viram uma linha para preenchimento. */
    public function renderHtml(string $html, array $ctx): string
    {
        $values = $this->values($ctx);
        $out = (string) preg_replace_callback(self::htmlToken(), static function (array $match) use ($values) {
            $key = mb_strtolower($match[1], 'UTF-8');
            if (! array_key_exists($key, $values)) {
                return $match[0];
            }

            return $values[$key] !== '' ? self::escapeHtml($values[$key]) : self::BLANK;
        }, $html);

        return Sanitize::cleanHtml($out);
    }

    public function render(string $templateId, array $ctx): array
    {
        $template = $this->get($templateId);

        return ['templateId' => $template->id, 'title' => $template->title, 'contentHtml' => $this->renderHtml($template->contentHtml, $ctx)];
    }
}
