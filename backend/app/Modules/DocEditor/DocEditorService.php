<?php

namespace App\Modules\DocEditor;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Context\RequestCtx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\FeatureAccess;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Models\Activity;
use App\Models\Membership;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityAttachmentsService;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Alerts\AlertsService;
use App\Modules\Billing\BillingService;
use App\Modules\Documents\DocumentsService;
use App\Modules\Documents\Files;
use App\Modules\Financial\EntriesService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/**
 * Edição de .docx no visualizador pelo ONLYOFFICE Docs (serviço `onlyoffice`, servido pelo nginx em /office/).
 *
 * O app abre uma sessão (`open`) e recebe a configuração do editor assinada. O ONLYOFFICE baixa o arquivo pela rota
 * pública `files/{token}` e devolve a edição pela `callback/{token}`; as duas passam pelo nginx interno e levam o token
 * desta classe (HMAC: escritório, pessoa, alvo, validade) e o JWT do ONLYOFFICE. A gravação roda no contexto de quem
 * abriu, com as mesmas regras de permissão das telas, e substitui o arquivo original.
 *
 * Alvos: documento (Documentos), anexo de atividade, anexo de lançamento financeiro e anexo de despesa.
 */
class DocEditorService
{
    public const TYPES = ['document', 'activityAttachment', 'entryAttachment', 'expenseAttachment'];

    /** Validade dos endereços entregues ao ONLYOFFICE: uma jornada de edição. */
    private const TTL = 12 * 3600;

    /** Por quanto tempo o "Concluir edição" espera o arquivo salvo. */
    private const FINISH_WAIT = 15;

    public function __construct(
        private DocumentsService $documents,
        private ActivityAttachmentsService $activityAttachments,
        private EntriesService $entries,
        private BillingService $billing,
        private StorageService $storage,
        private AlertsService $alerts,
    ) {}

    public static function enabled(): bool
    {
        return self::secret() !== '';
    }

    private static function secret(): string
    {
        return (string) config('orvya.doc_editor.secret', '');
    }

    /**
     * Abre (ou entra na) sessão de edição do alvo e devolve a configuração do `DocsAPI.DocEditor`, assinada.
     *
     * @param  array{type: string, id: string, attachmentId?: ?string, index?: ?int, dark?: ?bool}  $input
     * @return array{key: string, config: array<string, mixed>}
     */
    public function open(array $input): array
    {
        if (! self::enabled()) {
            throw Errors::rule('DOC_EDITOR_UNAVAILABLE', 'A edição de documentos não está disponível no momento.');
        }
        $target = self::target($input);
        if ($target['type'] === 'expenseAttachment' && isset($input['attachmentId'])) {
            // A lista pode ter mudado desde que a tela carregou: vale a posição atual do anexo escolhido.
            $target['index'] = $this->billing->attachmentIndex($target['id'], $input['attachmentId']);
        }
        $file = $this->file($target);
        if (! $file['canEdit']) {
            throw Errors::forbidden('Você não tem permissão para editar este arquivo.');
        }
        if (! preg_match('/\.docx$/i', $file['name'])) {
            throw Errors::rule('DOC_EDITOR_NOT_DOCX', 'Só arquivos do Word (.docx) podem ser editados aqui.');
        }
        $ctx = Ctx::get();
        $tenantId = Ctx::tenantId();
        $userId = Ctx::member()->userId;
        // Quem abre o mesmo arquivo durante uma sessão entra nela (edição em conjunto); depois que a sessão fecha, o
        // arquivo novo tem chave nova e a próxima abertura começa outra.
        $key = self::docKey($tenantId, $file['key']);
        // A sessão que passou a gravar em outro documento (este estava excluído ou trocado) não serve mais para este: ao
        // voltar da lixeira ele tem o mesmo arquivo, e a edição iria para o outro. Começa uma sessão própria.
        while (is_string($copy = Cache::get(self::copyKey($tenantId, $key))) && $copy !== $target['id']) {
            $key = substr(hash('sha256', "$key|{$file['key']}"), 0, 32);
        }
        $token = self::sign(['t' => $tenantId, 'u' => $userId, 'g' => $target, 'k' => $file['key'], 'n' => mb_substr($file['name'], 0, 120), 'x' => time() + self::TTL]);
        $app = rtrim((string) config('orvya.doc_editor.app_url'), '/');
        $config = [
            'type' => 'desktop',
            'documentType' => 'word',
            'width' => '100%',
            'height' => '100%',
            'document' => [
                'fileType' => 'docx',
                'key' => $key,
                'title' => $file['name'],
                'url' => "$app/api/v1/doc-editor/files/$token",
                'permissions' => ['edit' => true, 'review' => true, 'comment' => true, 'download' => true, 'print' => true, 'copy' => true],
            ],
            'editorConfig' => [
                'mode' => 'edit',
                'lang' => 'pt-BR',
                'region' => 'pt-BR',
                'callbackUrl' => "$app/api/v1/doc-editor/callback/$token",
                'user' => ['id' => $userId, 'name' => (string) ($ctx->userName ?? 'Usuário')],
                'customization' => [
                    'forcesave' => true,
                    'autosave' => true,
                    'compactHeader' => true,
                    'toolbarNoTabs' => false,
                    'hideRightMenu' => false,
                    'feedback' => false,
                    'help' => false,
                    'plugins' => false,
                    'macros' => false,
                    'about' => false,
                    'chat' => false,
                    'uiTheme' => ! empty($input['dark']) ? 'theme-dark' : 'theme-light',
                    'unit' => 'cm',
                    'zoom' => 100,
                ],
            ],
        ];
        $config['token'] = DocEditorJwt::encode($config, self::secret());
        Cache::put(self::ownerKey($key), $tenantId, self::TTL);

        return ['key' => $key, 'config' => $config];
    }

    /**
     * "Concluir edição": pede ao ONLYOFFICE que salve agora (forcesave) e espera o callback gravar o arquivo. `failed`
     * separa o que não gravou (a edição só existe no editor aberto) do que ainda está sendo salvo.
     *
     * `documentId` diz em que documento a edição ficou, quando não pôde entrar no original.
     *
     * @return array{saved: bool, failed?: bool, message?: string, documentId?: string}
     */
    public function finish(string $key): array
    {
        if (! self::enabled() || ! preg_match('/^[a-f0-9]{32}$/', $key)) {
            throw Errors::notFound('Sessão de edição não encontrada.');
        }
        $tenantId = Ctx::tenantId();
        if (Cache::get(self::ownerKey($key)) !== $tenantId) {
            throw Errors::notFound('Sessão de edição não encontrada.');
        }
        $since = microtime(true);
        $command = ['c' => 'forcesave', 'key' => $key];
        try {
            $jwt = DocEditorJwt::encode($command, self::secret());
            $response = Http::timeout(10)->withHeaders(['AuthorizationJwt' => "Bearer $jwt"])
                ->post(self::internal('/coauthoring/CommandService.ashx'), [...$command, 'token' => $jwt]);
            $error = (int) ($response->json('error') ?? -1);
        } catch (Throwable $e) {
            Log::warning('DocEditor: forcesave sem resposta do ONLYOFFICE.', ['error' => $e->getMessage()]);
            $error = -1;
        }
        // 4: nada mudou desde o último salvamento; 1: a sessão já fechou (o ONLYOFFICE salva sozinho ao fechar).
        if ($error === 4 || $error === 1) {
            return $this->retryFailed($tenantId, $key);
        }
        if ($error !== 0) {
            return self::notSaved('O editor não respondeu ao pedido de salvar.');
        }
        $deadline = $since + self::FINISH_WAIT;
        while (microtime(true) < $deadline) {
            $saved = Cache::get(self::savedKey($tenantId, $key));
            if (is_numeric($saved) && (float) $saved >= $since) {
                return self::savedResult($tenantId, $key);
            }
            $failed = Cache::get(self::failedKey($tenantId, $key));
            if (is_array($failed) && (float) $failed['at'] >= $since) {
                return self::notSaved($failed['message']);
            }
            usleep(400_000);
        }

        return ['saved' => false];
    }

    /** Sem alteração nova: vale o último salvamento. Se ele falhou, tenta gravar de novo o mesmo arquivo do editor. */
    private function retryFailed(string $tenantId, string $key): array
    {
        $failed = Cache::get(self::failedKey($tenantId, $key));
        if (! is_array($failed)) {
            return self::savedResult($tenantId, $key);
        }
        if ($failed['url'] === '') {
            return self::notSaved($failed['message']);
        }
        try {
            $this->store($failed['session'], $key, $failed['url']);
        } catch (Throwable $e) {
            Log::error('DocEditor: nova tentativa de gravar a edição falhou.', ['target' => $failed['session']['g'], 'error' => $e->getMessage()]);

            return self::notSaved(self::reason($e));
        }

        return self::savedResult($tenantId, $key);
    }

    /** @return array{saved: true, documentId?: string} */
    private static function savedResult(string $tenantId, string $key): array
    {
        $copy = Cache::get(self::copyKey($tenantId, $key));

        return ['saved' => true] + (is_string($copy) ? ['documentId' => $copy] : []);
    }

    /** @return array{saved: false, failed: true, message: string} */
    private static function notSaved(string $message): array
    {
        return ['saved' => false, 'failed' => true, 'message' => $message];
    }

    /** Motivo para quem editou: a regra que recusou, ou um texto geral quando a falha é do sistema. */
    private static function reason(Throwable $e): string
    {
        return $e instanceof AppError ? $e->getMessage() : 'Não foi possível gravar o arquivo agora.';
    }

    /** O ONLYOFFICE baixa o arquivo: token desta classe + JWT do ONLYOFFICE no cabeçalho. */
    public function download(string $token, ?string $authorization): Response
    {
        $session = self::verify($token);
        if (! $session || ! self::verifyHeader($authorization)) {
            throw Errors::forbidden();
        }

        return $this->asMember($session, function () use ($session) {
            $file = $this->file($this->sessionTarget($session, self::docKey($session['t'], $session['k'])));
            try {
                $stream = $this->storage->get($file['key']);
            } catch (Throwable) {
                throw Errors::notFound('Arquivo não encontrado no armazenamento.');
            }

            return Files::streamDownload($stream, $file['name'], \App\Core\Http\Http::DOCX);
        });
    }

    /**
     * Retorno do ONLYOFFICE. Status 2 (todos fecharam, com alteração) e 6 (forcesave): baixa o resultado do cache do
     * ONLYOFFICE e substitui o arquivo original. Se a gravação falha, responde `{"error":1}`: o ONLYOFFICE avisa quem
     * está no editor e, com todos fora, guarda o arquivo para a próxima abertura com a mesma chave. Status 3 e 7: ele
     * mesmo não conseguiu gerar o arquivo. Nos dois casos quem editou é avisado quando a sessão já fechou.
     *
     * @param  array<string, mixed>  $body
     */
    public function callback(string $token, array $body, ?string $authorization): array
    {
        $session = self::verify($token);
        $data = is_string($body['token'] ?? null) ? DocEditorJwt::decode($body['token'], self::secret()) : null;
        if (! $data && $authorization !== null && preg_match('/^Bearer\s+(.+)$/i', $authorization, $m)) {
            $data = DocEditorJwt::decode($m[1], self::secret());
            $data = is_array($data['payload'] ?? null) ? $data['payload'] : $data;
        }
        if (! $session || ! $data) {
            Log::warning('DocEditor: callback recusado (token ou JWT inválido).');

            return ['error' => 1];
        }
        $status = (int) ($data['status'] ?? 0);
        $key = (string) ($data['key'] ?? '');
        if ($status === 3 || $status === 7) {
            Log::error('DocEditor: o ONLYOFFICE não conseguiu salvar o arquivo.', ['target' => $session['g'], 'status' => $status]);
            $this->markFailed($session, $key, '', 'O editor não conseguiu salvar o arquivo.', $status === 3);

            return ['error' => 0];
        }
        if (! in_array($status, [2, 6], true)) {
            // 4: fecharam sem alterar. A sessão acabou: a próxima abertura usa a chave do arquivo atual.
            if ($status === 4) {
                $this->closeSession($session, $key);
            }

            return ['error' => 0];
        }
        $url = (string) ($data['url'] ?? '');
        try {
            $this->store($session, $key, $url);
            if ($status === 2) {
                $this->closeSession($session, $key);
            }
        } catch (Throwable $e) {
            Log::error('DocEditor: não foi possível gravar a edição.', ['target' => $session['g'], 'status' => $status, 'error' => $e->getMessage()]);
            $this->markFailed($session, $key, $url, self::reason($e), $status === 2);

            return ['error' => 1];
        }

        return ['error' => 0];
    }

    /** Baixa o resultado do editor e grava, um salvamento por vez em cada sessão (o do fechamento pode alcançar o anterior). */
    private function store(array $session, string $key, string $url): void
    {
        $bytes = $this->fetchResult($url);
        $hash = hash('sha256', $bytes);
        Cache::lock("docEditor:save:{$session['t']}:$key", 120)->block(30, function () use ($session, $key, $bytes, $hash) {
            $hashKey = self::hashKey($session['t'], $key);
            if (Cache::get($hashKey) !== $hash) {
                $this->asMember($session, fn () => $this->save($session, $key, $bytes));
                Cache::put($hashKey, $hash, self::TTL);
            }
        });
        Cache::forget(self::failedKey($session['t'], $key));
        Cache::put(self::savedKey($session['t'], $key), microtime(true), self::TTL);
    }

    /**
     * Guarda a falha para o "Concluir edição" (que tenta de novo) e, se ninguém está mais no editor, avisa quem editou.
     * Uma falha no próprio aviso não muda a resposta ao editor.
     */
    private function markFailed(array $session, string $key, string $url, string $message, bool $closed): void
    {
        Cache::put(self::failedKey($session['t'], $key), ['at' => microtime(true), 'url' => $url, 'session' => $session, 'message' => $message], self::TTL);
        if (! $closed) {
            return;
        }
        $target = $session['g'];
        [$link, $scope] = match ($target['type']) {
            'document' => ["/app/documents/{$target['id']}/edit", ['documentId' => $target['id']]],
            'activityAttachment' => [ActivityUtils::activityLink($target['id'], (string) Activity::admin()->where('tenantId', $session['t'])->whereKey($target['id'])->value('type')), ['activityId' => $target['id']]],
            'entryAttachment' => ['/app/financial', []],
            default => [null, []],
        };
        $this->alert($session, [
            'title' => "A edição de “{$this->fileLabel($session)}” não foi gravada",
            'body' => "$message Abra o arquivo no editor para conferir o texto e concluir a edição de novo.",
            'link' => $link,
        ] + $scope);
    }

    private function fileLabel(array $session): string
    {
        return (string) ($session['n'] ?? 'arquivo do Word');
    }

    private function alert(array $session, array $input): void
    {
        try {
            $this->alerts->notify($session['u'], ['tenantId' => $session['t'], 'category' => 'OTHER', 'important' => true] + $input);
        } catch (Throwable $e) {
            Log::error('DocEditor: aviso de edição não enviado.', ['target' => $session['g'], 'error' => $e->getMessage()]);
        }
    }

    /** Grava a edição por cima do original, já no contexto de quem abriu. */
    private function save(array $session, string $key, string $bytes): void
    {
        self::assertWritableTenant($session['t']);
        $target = $session['g'];
        switch ($target['type']) {
            case 'document':
                $copyKey = self::copyKey($session['t'], $key);
                $current = (string) (Cache::get($copyKey) ?: $target['id']);
                $saved = $this->documents->replaceFromEditor($current, $this->currentKey($session, $key), $bytes);
                if ($saved !== $target['id']) {
                    // A cada salvamento, para o desvio durar tanto quanto a sessão.
                    Cache::put($copyKey, $saved, self::TTL);
                }
                if ($saved !== $current) {
                    // O original mudou no meio: a sessão passa a gravar no documento à parte.
                    $this->alert($session, [
                        'title' => "Sua edição de “{$this->fileLabel($session)}” ficou em outro documento",
                        'body' => 'O arquivo original foi substituído ou excluído por outra pessoa enquanto você editava. Nada foi sobrescrito: confira os dois e fique com o certo.',
                        'link' => "/app/documents/$saved/edit",
                        'documentId' => $saved,
                    ]);
                }
                $newKey = $this->documents->editorFile($saved)['key'];
                break;
            case 'activityAttachment':
                if (! $this->file($target)['canEdit']) {
                    throw Errors::forbidden();
                }
                $this->activityAttachments->replaceFromEditor($target['id'], (string) $target['attachmentId'], $bytes);
                $newKey = $this->file($target)['key'];
                break;
            case 'entryAttachment':
                // Pela chave, e não pela posição: outro anexo pode ter saído da lista no meio da edição.
                self::assertAccess($target);
                $newKey = $this->entries->replaceAttachmentFromEditor($target['id'], $this->currentKey($session, $key), $bytes);
                break;
            default:
                self::assertAccess($target);
                $newKey = $this->billing->replaceAttachmentFromEditor($target['id'], $this->currentKey($session, $key), $bytes);
        }
        // A sessão continua com a mesma chave do ONLYOFFICE: quem abrir o arquivo novo entra nela.
        Cache::put(self::aliasKey($session['t'], $newKey), $key, self::TTL);
        Cache::put(self::currentFileKey($session['t'], $key), $newKey, self::TTL);
    }

    /** Chave atual do arquivo na sessão: a do último salvamento desta sessão ou a da abertura. */
    private function currentKey(array $session, string $key): string
    {
        return (string) (Cache::get(self::currentFileKey($session['t'], $key)) ?: $session['k']);
    }

    /** O anexo do lançamento é achado pela identidade do arquivo desta sessão: a posição muda se outra pessoa excluir um. */
    private function sessionTarget(array $session, string $key): array
    {
        $target = $session['g'];

        return $target['type'] === 'entryAttachment' ? ['attachmentId' => EntriesService::attachmentId($this->currentKey($session, $key))] + $target : $target;
    }

    private function closeSession(array $session, string $key): void
    {
        $current = Cache::get(self::currentFileKey($session['t'], $key));
        if (is_string($current)) {
            Cache::forget(self::aliasKey($session['t'], $current));
        }
        Cache::forget(self::aliasKey($session['t'], $session['k']));
    }

    /** Baixa o arquivo salvo do cache do ONLYOFFICE, sempre pela rede interna (o endereço recebido só dá o caminho). */
    private function fetchResult(string $url): string
    {
        $parts = parse_url($url);
        $path = (string) ($parts['path'] ?? '');
        $path = preg_replace('#^/office(?=/)#', '', $path) ?? '';
        if (! preg_match('#^/cache/files/[A-Za-z0-9._/-]+$#', $path) || str_contains($path, '..')) {
            throw new \RuntimeException('Endereço do arquivo salvo fora do cache do ONLYOFFICE.');
        }
        $query = isset($parts['query']) ? '?'.$parts['query'] : '';
        $response = Http::timeout(60)->withOptions(['allow_redirects' => false])->get(self::internal($path).$query);
        if (! $response->successful()) {
            throw new \RuntimeException('ONLYOFFICE respondeu '.$response->status().' ao baixar o arquivo salvo.');
        }
        $bytes = $response->body();
        if (strlen($bytes) < 4 || ! str_starts_with($bytes, "PK\x03\x04")) {
            throw new \RuntimeException('O arquivo salvo não é um .docx.');
        }
        if (strlen($bytes) > 25 * 1024 * 1024) {
            throw Errors::rule('FILE_TOO_LARGE', 'O arquivo editado passa do limite de 25 MB.');
        }

        return $bytes;
    }

    /**
     * Arquivo do alvo no contexto atual, pelas regras de cada tela (visibilidade, permissão de editar, acesso ao
     * financeiro e aos honorários).
     *
     * @return array{key: string, name: string, canEdit: bool}
     */
    private function file(array $target): array
    {
        self::assertAccess($target);

        return match ($target['type']) {
            'document' => $this->documents->editorFile($target['id']),
            'activityAttachment' => $this->activityAttachments->editorFile($target['id'], (string) $target['attachmentId']),
            'entryAttachment' => $this->entries->editorFile($target['id'], $target['attachmentId'] ?? $target['index']),
            'expenseAttachment' => $this->billing->editorFile($target['id'], (int) $target['index']),
            default => throw Errors::notFound(),
        };
    }

    /** Permissão do módulo do anexo (financeiro ou honorários); documento e atividade conferem a deles no serviço. */
    private static function assertAccess(array $target): void
    {
        $permission = ['entryAttachment' => 'financial.access', 'expenseAttachment' => 'honoraries.access'][$target['type']] ?? null;
        if ($permission !== null && ! Permissions::can(Ctx::member(), $permission)) {
            throw Errors::forbidden();
        }
        if ($target['type'] === 'expenseAttachment') {
            FeatureAccess::require('billing', Ctx::tenantId());
        }
    }

    /**
     * Roda como a pessoa que abriu o editor, no escritório dela, como se a requisição viesse dela: sem vínculo ativo
     * (saiu do escritório, foi bloqueada), nada é lido nem gravado.
     *
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    private function asMember(array $session, callable $fn): mixed
    {
        $tenant = Tenant::admin()->find($session['t']);
        $membership = Membership::admin()->where('tenantId', $session['t'])->where('userId', $session['u'])->first();
        if (! $tenant || $tenant->deletedAt || ! $membership || $membership->status !== 'ACTIVE' || $membership->isCustomerPortal) {
            throw Errors::forbidden();
        }
        $teamIds = TeamMember::admin()->where('tenantId', $session['t'])->where('userId', $session['u'])->pluck('teamId')->all();
        $ctx = new RequestCtx('doc-editor_'.(int) (microtime(true) * 1000), request()?->ip(), 'ONLYOFFICE');
        $ctx->userId = $session['u'];
        $ctx->userName = (string) (User::admin()->whereKey($session['u'])->value('name') ?? 'Usuário');
        $ctx->tenantId = $tenant->id;
        $ctx->member = MemberCtx::from($membership, $teamIds);

        return Ctx::run($ctx, $fn);
    }

    /** Escritório suspenso, cancelado ou com o teste vencido fica só leitura, como nas rotas do app. */
    private static function assertWritableTenant(string $tenantId): void
    {
        $tenant = Tenant::admin()->find($tenantId);
        $readOnly = ! $tenant || $tenant->status === 'SUSPENDED' || $tenant->status === 'CANCELED'
            || ($tenant->status === 'TRIAL' && $tenant->trialEndsAt && Carbon::parse($tenant->trialEndsAt)->lt(Carbon::now()));
        if ($readOnly) {
            throw Errors::forbidden('O escritório está em modo somente leitura.', 'TENANT_READ_ONLY');
        }
    }

    /** @return array{type: string, id: string, attachmentId: ?string, index: ?int} */
    private static function target(array $input): array
    {
        $type = (string) ($input['type'] ?? '');
        if (! in_array($type, self::TYPES, true)) {
            throw Errors::field('type', 'Tipo de arquivo inválido');
        }
        $attachmentId = $type === 'activityAttachment' || ($type === 'entryAttachment' && isset($input['attachmentId'])) ? (string) ($input['attachmentId'] ?? '') : null;
        $index = in_array($type, ['entryAttachment', 'expenseAttachment'], true) && $attachmentId === null ? (int) ($input['index'] ?? -1) : null;
        if ($attachmentId === '' || ($index !== null && $index < 0)) {
            throw Errors::field('attachmentId', 'Anexo não informado');
        }

        return ['type' => $type, 'id' => (string) $input['id'], 'attachmentId' => $attachmentId, 'index' => $index];
    }

    private static function verifyHeader(?string $authorization): bool
    {
        if ($authorization === null || ! preg_match('/^Bearer\s+(.+)$/i', $authorization, $m)) {
            return false;
        }

        return DocEditorJwt::decode($m[1], self::secret()) !== null;
    }

    private static function sign(array $payload): string
    {
        $body = DocEditorJwt::b64(json_encode($payload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES));

        return $body.'.'.DocEditorJwt::b64(hash_hmac('sha256', 'doc-editor|'.$body, self::tokenSecret(), true));
    }

    /** @return array{t: string, u: string, g: array, k: string, n?: string, x: int}|null */
    private static function verify(string $token): ?array
    {
        $parts = explode('.', $token);
        if (count($parts) !== 2 || ! self::enabled()) {
            return null;
        }
        $expected = DocEditorJwt::b64(hash_hmac('sha256', 'doc-editor|'.$parts[0], self::tokenSecret(), true));
        if (! hash_equals($expected, $parts[1])) {
            return null;
        }
        $data = json_decode((string) DocEditorJwt::unb64($parts[0]), true);
        if (! is_array($data) || ! is_string($data['t'] ?? null) || ! is_string($data['u'] ?? null) || ! is_array($data['g'] ?? null) || ! is_string($data['k'] ?? null) || (int) ($data['x'] ?? 0) < time()) {
            return null;
        }

        return $data;
    }

    /** Segredo dos tokens de endereço: separado do JWT do ONLYOFFICE, que fica também no contêiner dele. */
    private static function tokenSecret(): string
    {
        return hash('sha256', 'doc-editor-token|'.config('app.key'), true);
    }

    private static function internal(string $path): string
    {
        return rtrim((string) config('orvya.doc_editor.internal_url'), '/').$path;
    }

    private static function ownerKey(string $key): string
    {
        return "docEditor:owner:$key";
    }

    /** Chave do ONLYOFFICE para um arquivo: a da sessão aberta nele ou, sem sessão, a do próprio arquivo. */
    private static function docKey(string $tenantId, string $storageKey): string
    {
        return (string) (Cache::get(self::aliasKey($tenantId, $storageKey)) ?: substr(hash('sha256', $tenantId.'|'.$storageKey), 0, 32));
    }

    private static function aliasKey(string $tenantId, string $storageKey): string
    {
        return 'docEditor:alias:'.hash('sha256', $tenantId.'|'.$storageKey);
    }

    private static function currentFileKey(string $tenantId, string $key): string
    {
        return "docEditor:current:$tenantId:$key";
    }

    private static function savedKey(string $tenantId, string $key): string
    {
        return "docEditor:saved:$tenantId:$key";
    }

    private static function copyKey(string $tenantId, string $key): string
    {
        return "docEditor:copy:$tenantId:$key";
    }

    private static function failedKey(string $tenantId, string $key): string
    {
        return "docEditor:failed:$tenantId:$key";
    }

    private static function hashKey(string $tenantId, string $key): string
    {
        return "docEditor:hash:$tenantId:$key";
    }
}
