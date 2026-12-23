<?php

namespace App\Modules\Captain\Knowledge;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Models\CaptainAccount;
use App\Models\CaptainDocument;
use App\Models\CaptainResponse;
use App\Modules\Captain\Office\OfficeAccountService;
use App\Modules\Captain\Office\OfficeContext;
use App\Modules\Captain\Office\OfficePolicy;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Os documentos da base de conhecimento: entram (arquivo, endereço ou texto colado), são lidos em segundo plano e
 * viram perguntas e respostas esperando aprovação.
 *
 * O caminho é o do Captain do Chatwoot: criar o documento → ler o conteúdo → gerar as FAQs → apagar as FAQs antigas
 * que ninguém editou → gravar as novas. Lá são dois jobs (`CrawlJob` e `ResponseBuilderJob`); aqui é um só
 * ({@see JOB}), porque ler a página e gerar as FAQs acontece na mesma volta.
 */
class DocumentService
{
    public const JOB = 'captain.document.index';

    public const REEMBED_JOB = 'captain.response.reembed';

    public const KINDS = ['UPLOAD', 'URL', 'TEXT'];

    /** Releitura das páginas com acompanhamento ligado. */
    public const SYNC_JOB = 'captain.document.sync';

    private const EMPTY = 'Não foi encontrado conteúdo aproveitável neste documento.';

    /** Páginas relidas por minuto na volta do cron, para não disparar tudo de uma vez. */
    public const SYNC_BATCH = 20;

    /**
     * Uma tentativa por leitura. Cada volta chama o modelo e consome a franquia do escritório: repetir sozinho cobraria
     * de novo pelo mesmo documento. Quem quer tentar outra vez usa "Ler de novo" na tela.
     */
    private const INDEX_OPTS = ['attempts' => 1];

    public function __construct(
        private AssistantService $assistants,
        private DocumentSource $source,
        private FaqGenerator $generator,
        private ResponseService $responses,
        private StorageService $storage,
        private JobsService $jobs,
        private AuditService $audit,
        private OfficePolicy $policy,
    ) {}

    /** @return array<string, mixed> */
    public static function view(CaptainDocument $d): array
    {
        return [
            'id' => $d->id,
            'assistantId' => $d->assistantId,
            'title' => $d->title,
            'kind' => $d->kind,
            'sourceUrl' => $d->sourceUrl,
            'mimeType' => $d->mimeType,
            'sizeBytes' => $d->sizeBytes,
            'status' => $d->status,
            'error' => $d->error,
            'responseCount' => $d->responseCount,
            'syncEnabled' => $d->syncEnabled,
            'lastSyncedAt' => $d->lastSyncedAt?->toIso8601String(),
            'createdAt' => $d->createdAt?->toIso8601String(),
        ];
    }

    /**
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function list(string $assistantId, array $filters = []): array
    {
        $this->assistants->find($assistantId);
        $q = CaptainDocument::query()->where('assistantId', $assistantId);
        if (isset($filters['status'])) {
            $q->where('status', $filters['status']);
        }
        $rows = $q->orderByDesc('createdAt')->orderBy('id')->get();

        return [
            'items' => $rows->map(static fn (CaptainDocument $d) => self::view($d))->all(),
            'limit' => $this->policy->documentLimit(OfficePolicy::planOf(Ctx::tenantId())),
        ];
    }

    public function find(string $id): CaptainDocument
    {
        return CaptainDocument::query()->where('id', $id)->first()
            ?? throw Errors::notFound('Documento não encontrado.');
    }

    /**
     * Cria o documento e põe a leitura na fila.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function create(string $assistantId, array $input): array
    {
        $this->assistants->find($assistantId);
        $this->assertDocumentLimit();
        $kind = (string) $input['kind'];
        $document = match ($kind) {
            'TEXT' => $this->createText($assistantId, $input),
            'URL' => $this->createUrl($assistantId, $input),
            'UPLOAD' => $this->createUpload($assistantId, $input),
            default => throw Errors::field('kind', 'Escolha arquivo, endereço ou texto.'),
        };
        $this->audit->log(['action' => 'captain.document.create', 'entity' => 'CaptainDocument', 'entityId' => $document->id, 'after' => ['title' => $document->title, 'kind' => $document->kind]]);
        $this->jobs->enqueue(self::JOB, ['documentId' => $document->id], self::INDEX_OPTS);

        return self::view($document);
    }

    /** @param array<string, mixed> $input */
    private function createText(string $assistantId, array $input): CaptainDocument
    {
        $content = trim((string) ($input['content'] ?? ''));
        if ($content === '') {
            throw Errors::field('content', 'Cole o texto do documento.');
        }

        return CaptainDocument::query()->create([
            'tenantId' => Ctx::tenantId(),
            'assistantId' => $assistantId,
            'title' => self::title($input, 'Texto colado'),
            'kind' => 'TEXT',
            'content' => DocumentSource::cut($content),
            'sizeBytes' => strlen($content),
            'createdById' => Ctx::userId(),
        ]);
    }

    /** @param array<string, mixed> $input */
    private function createUrl(string $assistantId, array $input): CaptainDocument
    {
        $url = trim((string) ($input['sourceUrl'] ?? ''));
        DocumentSource::assertPublicHttpUrl($url);
        $duplicate = CaptainDocument::query()->where('assistantId', $assistantId)
            ->whereRaw('md5("sourceUrl") = md5(?)', [$url])->exists();
        if ($duplicate) {
            throw Errors::field('sourceUrl', 'Esse endereço já está na base de conhecimento deste assistente.');
        }

        return CaptainDocument::query()->create([
            'tenantId' => Ctx::tenantId(),
            'assistantId' => $assistantId,
            'title' => self::title($input, (string) (parse_url($url, PHP_URL_HOST) ?: $url)),
            'kind' => 'URL',
            'sourceUrl' => $url,
            'syncEnabled' => ($input['syncEnabled'] ?? false) === true,
            'createdById' => Ctx::userId(),
        ]);
    }

    /** @param array<string, mixed> $input */
    private function createUpload(string $assistantId, array $input): CaptainDocument
    {
        $name = trim((string) ($input['fileName'] ?? ''));
        $mime = strtolower(trim((string) ($input['mimeType'] ?? '')));
        $bytes = base64_decode((string) ($input['data'] ?? ''), true);
        if ($name === '' || $bytes === false || $bytes === '') {
            throw Errors::field('data', 'Envie o arquivo do documento.');
        }
        $allowed = [DocumentSource::UPLOAD_PDF_TYPE, ...DocumentSource::UPLOAD_TEXT_TYPES];
        if (! in_array($mime, $allowed, true)) {
            throw Errors::field('data', "«{$name}»: envie um PDF ou um arquivo de texto (TXT, Markdown, CSV). Para um documento do Word, salve como PDF ou cole o texto.");
        }
        if (strlen($bytes) > DocumentSource::MAX_UPLOAD) {
            $mb = (int) (DocumentSource::MAX_UPLOAD / 1024 / 1024);
            throw Errors::field('data', "«{$name}»: o arquivo passa de {$mb} MB.");
        }
        if ($mime === DocumentSource::UPLOAD_PDF_TYPE && ! str_starts_with($bytes, '%PDF-')) {
            throw Errors::field('data', "«{$name}»: o arquivo não é um PDF.");
        }
        $key = $this->storage->key(Ctx::tenantId(), 'captain-knowledge', $name);
        $this->storage->put($key, Crypto::encryptBuffer($bytes));

        return CaptainDocument::query()->create([
            'tenantId' => Ctx::tenantId(),
            'assistantId' => $assistantId,
            'title' => self::title($input, $name),
            'kind' => 'UPLOAD',
            'storageKey' => $key,
            'mimeType' => $mime,
            'sizeBytes' => strlen($bytes),
            'createdById' => Ctx::userId(),
        ]);
    }

    /** @param array<string, mixed> $input */
    public function update(string $id, array $input): array
    {
        $d = $this->find($id);
        $patch = [];
        if (isset($input['title'])) {
            $patch['title'] = mb_substr(trim((string) $input['title']), 0, 200);
        }
        if (isset($input['syncEnabled'])) {
            if ($d->kind !== 'URL' && $input['syncEnabled'] === true) {
                throw Errors::field('syncEnabled', 'Só um endereço da web pode ser acompanhado.');
            }
            $patch['syncEnabled'] = $input['syncEnabled'] === true;
        }
        if ($patch !== []) {
            $d->update($patch);
        }

        return self::view($d->refresh());
    }

    /** Lê o documento de novo e regera as FAQs. */
    public function reindex(string $id): array
    {
        $d = $this->find($id);
        if ($d->status === 'PROCESSING') {
            throw Errors::conflict('CAPTAIN_DOCUMENT_BUSY', 'Este documento já está sendo lido.');
        }
        $d->update(['status' => 'PENDING', 'error' => null]);
        // Sem o hash a releitura regera as FAQs mesmo que o conteúdo não tenha mudado: foi um pedido explícito.
        $this->jobs->enqueue(self::JOB, ['documentId' => $d->id, 'force' => true], self::INDEX_OPTS);

        return self::view($d->refresh());
    }

    public function delete(string $id): void
    {
        $d = $this->find($id);
        // As FAQs saem junto (ON DELETE CASCADE); o arquivo no armazenamento é apagado aqui.
        if ($d->storageKey !== null) {
            try {
                $this->storage->remove($d->storageKey);
            } catch (Throwable) {
                // Arquivo que já não está lá não impede a exclusão do documento.
            }
        }
        $d->delete();
        $this->audit->log(['action' => 'captain.document.delete', 'entity' => 'CaptainDocument', 'entityId' => $id, 'before' => ['title' => $d->title]]);
    }

    /**
     * O trabalho de fundo: lê o conteúdo, gera as FAQs e grava.
     *
     * Como no `ResponseBuilderJob` do Chatwoot, as FAQs anteriores deste documento que ninguém editou saem antes de as
     * novas entrarem; as editadas à mão ficam.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public function index(array $data): array
    {
        $documentId = (string) ($data['documentId'] ?? '');
        $force = ($data['force'] ?? false) === true;
        $d = CaptainDocument::query()->where('id', $documentId)->first();
        if ($d === null) {
            // Documento excluído entre o enfileiramento e a execução.
            return ['status' => 'GONE'];
        }
        $wasEmpty = $d->error === self::EMPTY;
        $d->update(['status' => 'PROCESSING', 'error' => null, 'lastSyncAttemptedAt' => Carbon::now()]);
        try {
            $read = $this->source->read($d);
            // O texto lido fica guardado: é o que a releitura compara e o que a tela mostra.
            if ($read['text'] !== $d->content) {
                $d->update(['content' => $read['text']]);
            } elseif ($wasEmpty && ! $force) {
                // O mesmo conteúdo que não rendeu pergunta nenhuma: consultar o modelo de novo só gastaria crédito.
                $d->update(['status' => 'FAILED', 'error' => self::EMPTY]);

                return ['status' => 'EMPTY'];
            }
            $hash = self::contentHash($read['text']);
            if (! $force && $hash !== null && $hash === $d->contentHash) {
                // A releitura trouxe o mesmo documento: as FAQs de antes continuam valendo, sem gastar crédito.
                $kept = (int) CaptainResponse::query()->where('documentId', $d->id)->count();
                $d->update(['status' => 'READY', 'responseCount' => $kept, 'lastSyncedAt' => Carbon::now()]);

                return ['status' => 'UNCHANGED', 'faqs' => $kept];
            }
            $faqs = $this->generator->generate($d, $read['text'], $read['attachments']);
        } catch (Throwable $e) {
            // Só o recado escrito para a pessoa aparece na tela; o detalhe de uma falha inesperada fica no job.
            $d->update(['status' => 'FAILED', 'error' => $e instanceof AppError ? mb_substr($e->getMessage(), 0, 500) : 'Não foi possível ler este documento. Tente de novo.']);

            throw $e;
        }
        if ($faqs === []) {
            $d->update(['status' => 'FAILED', 'error' => self::EMPTY]);

            return ['status' => 'EMPTY'];
        }
        $written = $this->replaceResponses($d, $faqs, $hash);
        $d->update([
            'status' => 'READY',
            'error' => null,
            'responseCount' => $written,
            'lastSyncedAt' => Carbon::now(),
        ]);

        return ['status' => 'READY', 'faqs' => $written];
    }

    /**
     * @param  list<array{question: string, answer: string}>  $faqs
     * @return int quantas FAQs o documento tem agora
     */
    private function replaceResponses(CaptainDocument $d, array $faqs, ?string $hash): int
    {
        CaptainResponse::query()->where('documentId', $d->id)->where('edited', false)->delete();
        $kept = CaptainResponse::query()->where('documentId', $d->id)->pluck('question')->all();
        $keptFingerprints = array_map(static fn (string $q) => mb_strtolower(trim($q)), $kept);
        foreach ($faqs as $faq) {
            if (in_array(mb_strtolower(trim($faq['question'])), $keptFingerprints, true)) {
                continue;
            }
            $r = CaptainResponse::query()->create([
                'tenantId' => $d->tenantId,
                'assistantId' => $d->assistantId,
                'documentId' => $d->id,
                'question' => $faq['question'],
                'answer' => $faq['answer'],
                'status' => 'PENDING',
                'source' => 'DOCUMENT',
            ]);
            $this->responses->embed($r);
        }
        if ($hash !== null) {
            $d->update(['contentHash' => $hash]);
        }

        return (int) CaptainResponse::query()->where('documentId', $d->id)->count();
    }

    /** O hash do texto lido, para a releitura saber se mudou algo. */
    private static function contentHash(string $text): ?string
    {
        // Do PDF o conteúdo não passa por aqui (vai direto ao modelo): sem texto, sem hash.
        return $text !== '' ? hash('sha256', $text) : null;
    }

    /**
     * Releitura das páginas acompanhadas, uma volta do cron: todas as que ainda não foram lidas hoje, em levas de
     * {@see SYNC_BATCH} por minuto. Fica de fora a do escritório sem o Assistente no plano ou com a base desligada: a
     * leitura só falharia.
     */
    public function syncDue(): array
    {
        // O dia de Brasília, e não um número de horas: a página lida ontem à tarde também é relida nesta madrugada.
        $today = Carbon::now(OfficeContext::TZ)->startOfDay()->utc();
        $due = CaptainDocument::admin()->where('kind', 'URL')->where('syncEnabled', true)
            ->where(static fn ($w) => $w->whereNull('lastSyncAttemptedAt')->orWhere('lastSyncAttemptedAt', '<', $today))
            ->orderByRaw('"lastSyncAttemptedAt" nulls first')
            ->get(['id', 'tenantId']);
        $uses = [];
        $queued = 0;
        foreach ($due as $d) {
            if (! ($uses[$d->tenantId] ??= $this->usesKnowledge($d->tenantId))) {
                continue;
            }
            $this->jobs->enqueue(self::JOB, ['documentId' => $d->id, '__tenantId' => $d->tenantId], self::INDEX_OPTS + ['delay' => intdiv($queued, self::SYNC_BATCH) * 60_000]);
            $queued++;
        }

        return ['enfileirados' => $queued];
    }

    private function usesKnowledge(string $tenantId): bool
    {
        $a = CaptainAccount::admin()->where('tenantId', $tenantId)->first();

        return $this->policy->availableFor($tenantId) && ($a === null || OfficeAccountService::features($a)['knowledge']);
    }

    private function assertDocumentLimit(): void
    {
        $limit = $this->policy->documentLimit(OfficePolicy::planOf(Ctx::tenantId()));
        if (CaptainDocument::query()->count() >= $limit) {
            throw Errors::planLimit('O plano permite '.($limit === 1 ? '1 documento' : "$limit documentos").' na base de conhecimento.');
        }
    }

    /** @param array<string, mixed> $input */
    private static function title(array $input, string $fallback): string
    {
        $title = trim((string) ($input['title'] ?? ''));

        return mb_substr($title !== '' ? $title : $fallback, 0, 200);
    }
}
