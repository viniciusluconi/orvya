<?php

namespace App\Modules\Captain;

use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Support\Crypto;
use App\Models\CaptainAssistant;
use App\Models\CaptainCustomTool;
use App\Models\CaptainDocument;
use App\Models\CaptainMcpServer;
use App\Models\CaptainResponse;
use App\Models\CaptainScenario;
use App\Models\CaptainSession;
use App\Models\SupportInbox;
use App\Modules\Captain\Engine\CaptainEngine;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Assistentes do Captain (Super Admin › Captain): cadastro, base de conhecimento (documentos e FAQs), cenários,
 * ferramentas HTTP, servidores MCP, a sincronização com o agente gerenciado e o uso do mês.
 *
 * Cada alteração marca o assistente para sincronizar (`syncedAt` vazio) e enfileira `captain.sync`; a resposta a uma
 * conversa também sincroniza antes, se preciso. O agente ganha uma versão nova a cada sincronização; as sessões já
 * abertas ficam na versão delas até a conversa recomeçar.
 */
class CaptainAssistantsService
{
    public const JOB_SYNC = 'captain.sync';

    public const JOB_DOCUMENT = 'captain.document';

    public const MAX_ASSISTANTS = 20;

    public const MAX_DOCUMENTS = 300;

    public const MAX_TOOLS = 30;

    public const MAX_MCP = 10;

    public function __construct(
        private CaptainEngine $engine,
        private CaptainSettings $settings,
        private CaptainTools $tools,
        private JobsService $jobs,
        private AuditService $audit,
    ) {}

    // ---------------------------------------------------------------- assistentes

    public function find(string $id): CaptainAssistant
    {
        return CaptainAssistant::admin()->where('id', $id)->first() ?? throw Errors::notFound('Assistente não encontrado.');
    }

    /** @return list<array<string, mixed>> */
    public function list(): array
    {
        $count = static fn (string $model, string $extra = '') => $model::admin()->selectRaw('"assistantId", count(*) AS n')->when($extra !== '', static fn ($q) => $q->whereRaw($extra))->groupBy('assistantId')->pluck('n', 'assistantId');
        $docs = $count(CaptainDocument::class);
        $faqs = $count(CaptainResponse::class, "\"status\" = 'approved'");
        $pending = $count(CaptainResponse::class, "\"status\" = 'pending'");
        $inboxes = SupportInbox::admin()->whereNotNull('captainAssistantId')->get(['id', 'name', 'channel', 'captainAssistantId'])->groupBy('captainAssistantId');

        return CaptainAssistant::admin()->orderBy('name')->get()->map(fn (CaptainAssistant $a) => [
            'id' => $a->id,
            'name' => $a->name,
            'description' => $a->description,
            'model' => $a->model,
            'documents' => (int) ($docs[$a->id] ?? 0),
            'responses' => (int) ($faqs[$a->id] ?? 0),
            'pendingResponses' => (int) ($pending[$a->id] ?? 0),
            'inboxes' => ($inboxes[$a->id] ?? collect())->map(static fn ($i) => ['id' => $i->id, 'name' => $i->name, 'channel' => $i->channel])->values()->all(),
            'sync' => $this->syncState($a),
            'updatedAt' => $a->updatedAt->toIso8601String(),
        ])->values()->all();
    }

    /** @return array{status: 'synced'|'pending'|'failed', agentId: string|null, version: int|null, at: string|null, error: string|null} */
    private function syncState(CaptainAssistant $a): array
    {
        return [
            'status' => $a->syncError ? 'failed' : ($a->syncedAt && $a->anthropicAgentId ? 'synced' : 'pending'),
            'agentId' => $a->anthropicAgentId,
            'version' => $a->anthropicAgentVersion,
            'at' => $a->syncedAt?->toIso8601String(),
            'error' => $a->syncError,
        ];
    }

    /** @return array<string, mixed> */
    public function detail(CaptainAssistant $a): array
    {
        return [
            'id' => $a->id,
            'name' => $a->name,
            'description' => $a->description,
            'model' => $a->model,
            'config' => CaptainPrompt::config($a),
            'responseGuidelines' => array_values(is_array($a->responseGuidelines) ? $a->responseGuidelines : []),
            'guardrails' => array_values(is_array($a->guardrails) ? $a->guardrails : []),
            'inboxes' => SupportInbox::admin()->where('captainAssistantId', $a->id)->orderBy('name')->get(['id', 'name', 'channel'])->map(static fn ($i) => ['id' => $i->id, 'name' => $i->name, 'channel' => $i->channel])->values()->all(),
            'sync' => $this->syncState($a),
            'tools' => array_map(static fn ($t) => ['name' => $t['name'], 'description' => $t['description']], $this->tools->definitions($a)),
        ];
    }

    /** @param array<string, mixed> $input */
    public function create(array $input): CaptainAssistant
    {
        if (CaptainAssistant::admin()->count() >= self::MAX_ASSISTANTS) {
            throw Errors::rule('CAPTAIN_ASSISTANT_LIMIT', 'Limite de '.self::MAX_ASSISTANTS.' assistentes.');
        }
        $a = CaptainAssistant::admin()->create([
            'name' => $input['name'],
            'description' => $input['description'] ?? '',
            'model' => $input['model'] ?? CaptainSettings::DEFAULT_MODEL,
            'config' => self::cleanConfig($input['config'] ?? []),
            'responseGuidelines' => self::cleanLines($input['responseGuidelines'] ?? []),
            'guardrails' => self::cleanLines($input['guardrails'] ?? []),
        ]);
        $this->audit->log(['action' => 'captain.assistant.create', 'entity' => 'CaptainAssistant', 'entityId' => $a->id, 'tenantId' => null, 'after' => ['nome' => $a->name, 'modelo' => $a->model]]);
        $this->queueSync($a);

        return $a;
    }

    /** @param array<string, mixed> $input */
    public function update(CaptainAssistant $a, array $input): CaptainAssistant
    {
        $changes = [];
        foreach (['name', 'description', 'model'] as $f) {
            if (array_key_exists($f, $input) && $input[$f] !== null) {
                $changes[$f] = $input[$f];
            }
        }
        if (array_key_exists('config', $input)) {
            $changes['config'] = self::cleanConfig(array_merge(is_array($a->config) ? $a->config : [], (array) $input['config']));
        }
        foreach (['responseGuidelines', 'guardrails'] as $f) {
            if (array_key_exists($f, $input)) {
                $changes[$f] = self::cleanLines((array) $input[$f]);
            }
        }
        if ($changes) {
            $a->update($changes);
            $this->audit->log(['action' => 'captain.assistant.update', 'entity' => 'CaptainAssistant', 'entityId' => $a->id, 'tenantId' => null, 'after' => ['nome' => $a->name, 'campos' => array_keys($changes)]]);
            $this->queueSync($a);
        }

        return $a->refresh();
    }

    public function delete(CaptainAssistant $a): void
    {
        $agentId = $a->anthropicAgentId;
        $vaults = CaptainMcpServer::admin()->where('assistantId', $a->id)->whereNotNull('anthropicVaultId')->pluck('anthropicVaultId')->all();
        $a->delete();
        $this->audit->log(['action' => 'captain.assistant.delete', 'entity' => 'CaptainAssistant', 'entityId' => $a->id, 'tenantId' => null, 'before' => ['nome' => $a->name]]);
        try {
            if ($agentId) {
                $this->engine->archiveAgent($agentId);
            }
            foreach ($vaults as $v) {
                $this->engine->archiveVault($v);
            }
        } catch (Throwable $e) {
            Log::warning('Captain: agente ou cofre não arquivado: '.$e->getMessage());
        }
    }

    /** @param array<string, mixed> $config */
    private static function cleanConfig(array $config): array
    {
        $out = [];
        foreach (['featureFaq', 'featureMemory', 'featureContactAttributes', 'featureResolve', 'featureNotes', 'featureLabels'] as $f) {
            if (array_key_exists($f, $config)) {
                $out[$f] = (bool) $config[$f];
            }
        }
        foreach (['productName' => 60, 'handoffMessage' => 500, 'resolutionMessage' => 500] as $f => $max) {
            if (array_key_exists($f, $config) && is_string($config[$f])) {
                $out[$f] = mb_substr(trim($config[$f]), 0, $max);
            }
        }

        return $out;
    }

    /** @return list<string> */
    private static function cleanLines(array $lines): array
    {
        return array_values(array_slice(array_filter(array_map(static fn ($l) => is_string($l) ? mb_substr(trim($l), 0, 300) : '', $lines), static fn ($l) => $l !== ''), 0, 30));
    }

    // ---------------------------------------------------------------- sincronização

    /** Marca para sincronizar e enfileira (o job junta alterações seguidas). */
    public function queueSync(CaptainAssistant $a): void
    {
        CaptainAssistant::admin()->where('id', $a->id)->update(['syncedAt' => null]);
        if (! $this->settings->configured()) {
            return;
        }
        try {
            $this->jobs->enqueue(self::JOB_SYNC, ['assistantId' => $a->id], ['jobId' => 'captain-sync-'.$a->id.'-'.intdiv(time(), 5), 'delay' => 3000, 'attempts' => 3, 'backoff' => ['type' => 'exponential', 'delay' => 10_000], 'removeOnComplete' => ['age' => 3600], 'removeOnFail' => ['age' => 86400]]);
        } catch (Throwable $e) {
            Log::warning('Captain: sincronização não enfileirada: '.$e->getMessage());
        }
    }

    /** Job `captain.sync`. */
    public function syncJob(string $assistantId): string
    {
        $a = CaptainAssistant::admin()->where('id', $assistantId)->first();
        if (! $a || ($a->syncedAt && $a->anthropicAgentId)) {
            return 'SKIPPED';
        }
        $this->sync($a);

        return 'SYNCED';
    }

    /** Cria ou atualiza o agente gerenciado (e os cofres dos servidores MCP com token). */
    public function sync(CaptainAssistant $a): CaptainAssistant
    {
        try {
            $mcp = [];
            foreach (CaptainMcpServer::admin()->where('assistantId', $a->id)->where('enabled', true)->orderBy('name')->get() as $s) {
                if ($s->tokenEnc && ! $s->anthropicCredentialId) {
                    $cred = $this->engine->mcpCredential($s->name, $s->url, Crypto::decrypt($s->tokenEnc), $s->anthropicVaultId);
                    $s->update(['anthropicVaultId' => $cred['vaultId'], 'anthropicCredentialId' => $cred['credentialId']]);
                }
                $mcp[] = ['name' => $s->name, 'url' => $s->url];
            }
            $scenarios = CaptainScenario::admin()->where('assistantId', $a->id)->orderBy('title')->get();
            $agent = $this->engine->syncAgent([
                'name' => 'Captain · '.$a->name,
                'description' => mb_substr($a->description ?: 'Assistente Captain do Orvya', 0, 500),
                'model' => $a->model,
                'system' => CaptainPrompt::system($a, $scenarios),
                'tools' => $this->tools->definitions($a),
                'mcpServers' => $mcp,
                'metadata' => ['app' => 'orvya-captain', 'assistantId' => $a->id],
            ], $a->anthropicAgentId, $a->anthropicAgentVersion);
            $a->update(['anthropicAgentId' => $agent['id'], 'anthropicAgentVersion' => $agent['version'], 'syncedAt' => Carbon::now(), 'syncError' => null]);
        } catch (Throwable $e) {
            $a->update(['syncError' => mb_substr($e->getMessage(), 0, 500)]);
            throw $e;
        }

        return $a->refresh();
    }

    // ---------------------------------------------------------------- documentos

    /** @return list<array<string, mixed>> */
    public function documents(CaptainAssistant $a): array
    {
        return CaptainDocument::admin()->where('assistantId', $a->id)->orderByDesc('createdAt')->get(['id', 'title', 'sourceUrl', 'status', 'error', 'createdAt', 'updatedAt'])
            ->map(static fn (CaptainDocument $d) => ['id' => $d->id, 'title' => $d->title, 'sourceUrl' => $d->sourceUrl, 'status' => $d->status, 'error' => $d->error, 'createdAt' => $d->createdAt->toIso8601String()])
            ->values()->all();
    }

    public function document(CaptainAssistant $a, string $id): CaptainDocument
    {
        return CaptainDocument::admin()->where('assistantId', $a->id)->where('id', $id)->first() ?? throw Errors::notFound('Documento não encontrado.');
    }

    /** @param array{title?: string|null, content?: string|null, url?: string|null} $input */
    public function createDocument(CaptainAssistant $a, array $input): CaptainDocument
    {
        if (CaptainDocument::admin()->where('assistantId', $a->id)->count() >= self::MAX_DOCUMENTS) {
            throw Errors::rule('CAPTAIN_DOCUMENT_LIMIT', 'Limite de '.self::MAX_DOCUMENTS.' documentos por assistente.');
        }
        $url = trim((string) ($input['url'] ?? ''));
        if ($url !== '') {
            OutboundUrl::check($url);
            $doc = CaptainDocument::admin()->create(['assistantId' => $a->id, 'title' => trim((string) ($input['title'] ?? '')) ?: $url, 'sourceUrl' => $url, 'content' => '', 'status' => 'processing']);
            try {
                $this->jobs->enqueue(self::JOB_DOCUMENT, ['documentId' => $doc->id], ['jobId' => 'captain-doc-'.$doc->id, 'attempts' => 1, 'removeOnComplete' => ['age' => 3600], 'removeOnFail' => ['age' => 86400]]);
            } catch (Throwable $e) {
                $doc->update(['status' => 'failed', 'error' => 'Não foi possível baixar a página agora.']);
            }
        } else {
            $content = mb_substr(trim((string) ($input['content'] ?? '')), 0, CaptainKnowledge::MAX_DOCUMENT_CHARS);
            if ($content === '') {
                throw Errors::field('content', 'Cole o texto ou informe a URL.');
            }
            $doc = CaptainDocument::admin()->create(['assistantId' => $a->id, 'title' => trim((string) ($input['title'] ?? '')) ?: mb_substr($content, 0, 60), 'content' => $content, 'status' => 'ready']);
        }
        $this->audit->log(['action' => 'captain.document.create', 'entity' => 'CaptainDocument', 'entityId' => $doc->id, 'tenantId' => null, 'after' => ['assistente' => $a->name, 'titulo' => $doc->title]]);

        return $doc;
    }

    public function deleteDocument(CaptainAssistant $a, string $id): void
    {
        $doc = $this->document($a, $id);
        $doc->delete();
        $this->audit->log(['action' => 'captain.document.delete', 'entity' => 'CaptainDocument', 'entityId' => $doc->id, 'tenantId' => null, 'before' => ['assistente' => $a->name, 'titulo' => $doc->title]]);
    }

    // ---------------------------------------------------------------- FAQs

    /** @return list<array<string, mixed>> */
    public function responses(CaptainAssistant $a, ?string $status = null, ?string $q = null): array
    {
        $query = CaptainResponse::admin()->where('assistantId', $a->id)->when($status, static fn ($w) => $w->where('status', $status));
        if ($q !== null && ($ts = CaptainKnowledge::tsquery($q)) !== null) {
            $query->whereRaw("to_tsvector('portuguese', \"question\" || ' ' || \"answer\") @@ to_tsquery('portuguese', ?)", [$ts]);
        }

        return $query->orderByDesc('updatedAt')->limit(500)->get()
            ->map(static fn (CaptainResponse $r) => ['id' => $r->id, 'question' => $r->question, 'answer' => $r->answer, 'status' => $r->status, 'documentId' => $r->documentId, 'conversationId' => $r->conversationId, 'updatedAt' => $r->updatedAt->toIso8601String()])
            ->values()->all();
    }

    public function response(CaptainAssistant $a, string $id): CaptainResponse
    {
        return CaptainResponse::admin()->where('assistantId', $a->id)->where('id', $id)->first() ?? throw Errors::notFound('FAQ não encontrado.');
    }

    /** @param array{question: string, answer: string, status?: string, conversationId?: string|null} $input */
    public function createResponse(CaptainAssistant $a, array $input): CaptainResponse
    {
        return CaptainResponse::admin()->create(['assistantId' => $a->id, 'question' => $input['question'], 'answer' => $input['answer'], 'status' => $input['status'] ?? 'approved', 'conversationId' => $input['conversationId'] ?? null]);
    }

    /** @param array{question?: string, answer?: string, status?: string} $input */
    public function updateResponse(CaptainAssistant $a, string $id, array $input): CaptainResponse
    {
        $r = $this->response($a, $id);
        $r->update(array_filter(['question' => $input['question'] ?? null, 'answer' => $input['answer'] ?? null, 'status' => $input['status'] ?? null], static fn ($v) => $v !== null));

        return $r->refresh();
    }

    public function deleteResponse(CaptainAssistant $a, string $id): void
    {
        $this->response($a, $id)->delete();
    }

    // ---------------------------------------------------------------- cenários

    /** @return list<array<string, mixed>> */
    public function scenarios(CaptainAssistant $a): array
    {
        return CaptainScenario::admin()->where('assistantId', $a->id)->orderBy('title')->get()
            ->map(static fn (CaptainScenario $s) => ['id' => $s->id, 'title' => $s->title, 'description' => $s->description, 'instruction' => $s->instruction, 'enabled' => (bool) $s->enabled])
            ->values()->all();
    }

    /** @param array{id?: string|null, title: string, description: string, instruction: string, enabled?: bool} $input */
    public function saveScenario(CaptainAssistant $a, array $input): CaptainScenario
    {
        $data = ['title' => $input['title'], 'description' => $input['description'], 'instruction' => $input['instruction'], 'enabled' => $input['enabled'] ?? true];
        if (! empty($input['id'])) {
            $s = CaptainScenario::admin()->where('assistantId', $a->id)->where('id', $input['id'])->first() ?? throw Errors::notFound('Cenário não encontrado.');
            $s->update($data);
        } else {
            $s = CaptainScenario::admin()->create(['assistantId' => $a->id] + $data);
        }
        $this->queueSync($a);

        return $s->refresh();
    }

    public function deleteScenario(CaptainAssistant $a, string $id): void
    {
        CaptainScenario::admin()->where('assistantId', $a->id)->where('id', $id)->delete();
        $this->queueSync($a);
    }

    // ---------------------------------------------------------------- ferramentas HTTP

    /** @return array<string, mixed> */
    private static function toolView(CaptainCustomTool $t): array
    {
        return [
            'id' => $t->id, 'slug' => $t->slug, 'title' => $t->title, 'description' => $t->description, 'endpointUrl' => $t->endpointUrl,
            'httpMethod' => $t->httpMethod, 'authType' => $t->authType, 'authHeader' => $t->authHeader, 'hasSecret' => (bool) $t->authSecretEnc,
            'params' => array_values(is_array($t->params) ? $t->params : []), 'requestTemplate' => $t->requestTemplate, 'enabled' => (bool) $t->enabled,
        ];
    }

    /** @return list<array<string, mixed>> */
    public function customTools(CaptainAssistant $a): array
    {
        return CaptainCustomTool::admin()->where('assistantId', $a->id)->orderBy('slug')->get()->map(static fn ($t) => self::toolView($t))->values()->all();
    }

    /** @param array<string, mixed> $input */
    public function saveCustomTool(CaptainAssistant $a, array $input): array
    {
        OutboundUrl::check((string) preg_replace('/\{\{\s*[A-Za-z0-9_]+\s*\}\}/', 'x', $input['endpointUrl']));
        $data = [
            'slug' => $input['slug'], 'title' => $input['title'], 'description' => $input['description'], 'endpointUrl' => $input['endpointUrl'],
            'httpMethod' => $input['httpMethod'] ?? 'GET', 'authType' => $input['authType'] ?? 'none', 'authHeader' => $input['authHeader'] ?? null,
            'params' => array_values($input['params'] ?? []), 'requestTemplate' => $input['requestTemplate'] ?? null, 'enabled' => $input['enabled'] ?? true,
        ];
        if (is_string($input['authSecret'] ?? null) && $input['authSecret'] !== '') {
            $data['authSecretEnc'] = Crypto::encrypt($input['authSecret']);
        }
        if ($data['authType'] === 'none') {
            $data['authSecretEnc'] = null;
        }
        $dup = CaptainCustomTool::admin()->where('assistantId', $a->id)->where('slug', $data['slug'])->when(! empty($input['id']), static fn ($q) => $q->where('id', '!=', $input['id']))->exists();
        if ($dup) {
            throw Errors::field('slug', 'Já existe uma ferramenta com este identificador.');
        }
        if (! empty($input['id'])) {
            $t = CaptainCustomTool::admin()->where('assistantId', $a->id)->where('id', $input['id'])->first() ?? throw Errors::notFound('Ferramenta não encontrada.');
            $t->update($data);
        } else {
            if (CaptainCustomTool::admin()->where('assistantId', $a->id)->count() >= self::MAX_TOOLS) {
                throw Errors::rule('CAPTAIN_TOOL_LIMIT', 'Limite de '.self::MAX_TOOLS.' ferramentas por assistente.');
            }
            $t = CaptainCustomTool::admin()->create(['assistantId' => $a->id] + $data);
        }
        $this->audit->log(['action' => 'captain.tool.save', 'entity' => 'CaptainCustomTool', 'entityId' => $t->id, 'tenantId' => null, 'after' => ['assistente' => $a->name, 'ferramenta' => $t->slug, 'url' => $t->endpointUrl]]);
        $this->queueSync($a);

        return self::toolView($t->refresh());
    }

    public function deleteCustomTool(CaptainAssistant $a, string $id): void
    {
        CaptainCustomTool::admin()->where('assistantId', $a->id)->where('id', $id)->delete();
        $this->queueSync($a);
    }

    /**
     * Teste da ferramenta com valores de exemplo.
     *
     * @param  array<string, mixed>  $input
     * @return array{ok: bool, response: string}
     */
    public function testCustomTool(CaptainAssistant $a, string $id, array $input): array
    {
        $t = CaptainCustomTool::admin()->where('assistantId', $a->id)->where('id', $id)->first() ?? throw Errors::notFound('Ferramenta não encontrada.');
        [$text, $isError] = $this->tools->http($t, $input);

        return ['ok' => ! $isError, 'response' => $text];
    }

    // ---------------------------------------------------------------- servidores MCP

    /** @return list<array<string, mixed>> */
    public function mcpServers(CaptainAssistant $a): array
    {
        return CaptainMcpServer::admin()->where('assistantId', $a->id)->orderBy('name')->get()
            ->map(static fn (CaptainMcpServer $s) => ['id' => $s->id, 'name' => $s->name, 'url' => $s->url, 'hasToken' => (bool) $s->tokenEnc, 'vaulted' => (bool) $s->anthropicCredentialId, 'enabled' => (bool) $s->enabled])
            ->values()->all();
    }

    /** @param array{id?: string|null, name: string, url: string, token?: string|null, enabled?: bool} $input */
    public function saveMcpServer(CaptainAssistant $a, array $input): void
    {
        OutboundUrl::check($input['url']);
        $data = ['name' => $input['name'], 'url' => $input['url'], 'enabled' => $input['enabled'] ?? true];
        $newToken = is_string($input['token'] ?? null) && $input['token'] !== '';
        if (! empty($input['id'])) {
            $s = CaptainMcpServer::admin()->where('assistantId', $a->id)->where('id', $input['id'])->first() ?? throw Errors::notFound('Servidor MCP não encontrado.');
            if ($newToken || $s->url !== $data['url']) {
                // Token ou endereço novo: outra credencial no cofre na próxima sincronização.
                $data['anthropicCredentialId'] = null;
            }
            if ($newToken) {
                $data['tokenEnc'] = Crypto::encrypt($input['token']);
            }
            $s->update($data);
        } else {
            if (CaptainMcpServer::admin()->where('assistantId', $a->id)->count() >= self::MAX_MCP) {
                throw Errors::rule('CAPTAIN_MCP_LIMIT', 'Limite de '.self::MAX_MCP.' servidores MCP por assistente.');
            }
            if (CaptainMcpServer::admin()->where('assistantId', $a->id)->where('name', $data['name'])->exists()) {
                throw Errors::field('name', 'Já existe um servidor com este nome.');
            }
            $s = CaptainMcpServer::admin()->create(['assistantId' => $a->id, 'tokenEnc' => $newToken ? Crypto::encrypt($input['token']) : null] + $data);
        }
        $this->audit->log(['action' => 'captain.mcp.save', 'entity' => 'CaptainMcpServer', 'entityId' => $s->id, 'tenantId' => null, 'after' => ['assistente' => $a->name, 'nome' => $s->name, 'url' => $s->url]]);
        $this->queueSync($a);
    }

    public function deleteMcpServer(CaptainAssistant $a, string $id): void
    {
        $s = CaptainMcpServer::admin()->where('assistantId', $a->id)->where('id', $id)->first() ?? throw Errors::notFound('Servidor MCP não encontrado.');
        $s->delete();
        if ($s->anthropicVaultId) {
            try {
                $this->engine->archiveVault($s->anthropicVaultId);
            } catch (Throwable $e) {
                Log::warning('Captain: cofre não arquivado: '.$e->getMessage());
            }
        }
        $this->queueSync($a);
    }

    // ---------------------------------------------------------------- uso

    /** Gasto do mês (todas as sessões), em centavos de dólar. */
    public static function monthCostCents(): int
    {
        return (int) CaptainSession::admin()->where('createdAt', '>=', Carbon::now()->startOfMonth())->sum('costCents');
    }

    /** @return array<string, mixed> */
    public function usage(?string $month = null): array
    {
        $start = $month && preg_match('/^\d{4}-\d{2}$/', $month) ? Carbon::createFromFormat('Y-m-d H:i:s', $month.'-01 00:00:00') : Carbon::now()->startOfMonth();
        $end = $start->copy()->addMonth();
        $rows = CaptainSession::admin()->where('createdAt', '>=', $start)->where('createdAt', '<', $end)
            ->selectRaw('"assistantId", "playground", count(*) AS sessions, sum("costCents") AS cost, sum("inputTokens") AS input, sum("outputTokens") AS output, sum("replies") AS replies, sum("handoffs") AS handoffs')
            ->groupBy('assistantId', 'playground')->get();
        $names = CaptainAssistant::admin()->pluck('name', 'id');
        $by = [];
        foreach ($rows as $r) {
            $id = $r->assistantId;
            $by[$id] ??= ['assistantId' => $id, 'name' => $names[$id] ?? 'Assistente excluído', 'conversations' => 0, 'playground' => 0, 'replies' => 0, 'handoffs' => 0, 'costCents' => 0, 'inputTokens' => 0, 'outputTokens' => 0];
            $by[$id][$r->playground ? 'playground' : 'conversations'] += (int) $r->sessions;
            foreach (['replies' => 'replies', 'handoffs' => 'handoffs', 'costCents' => 'cost', 'inputTokens' => 'input', 'outputTokens' => 'output'] as $k => $col) {
                $by[$id][$k] += (int) $r->{$col};
            }
        }
        $list = array_values($by);
        $total = array_sum(array_column($list, 'costCents'));
        $conversations = array_sum(array_column($list, 'conversations'));
        $handoffs = array_sum(array_column($list, 'handoffs'));

        return [
            'month' => $start->format('Y-m'),
            'assistants' => $list,
            'totals' => [
                'costCents' => $total,
                'conversations' => $conversations,
                'replies' => array_sum(array_column($list, 'replies')),
                'handoffs' => $handoffs,
                'resolvedByCaptainRate' => $conversations > 0 ? round(1 - min($handoffs, $conversations) / $conversations, 3) : null,
            ],
            'monthlyLimitCents' => $this->settings->monthlyLimitCents(),
        ];
    }
}
