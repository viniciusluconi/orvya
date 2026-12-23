<?php

namespace App\Modules\DocEditor;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Context\RequestCtx;
use App\Core\Errors\Errors;
use App\Core\Services\FeatureAccess;
use App\Core\Services\StorageService;
use App\Core\Shared\Permissions;
use App\Models\Membership;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityAttachmentsService;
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
        $token = self::sign(['t' => $tenantId, 'u' => $userId, 'g' => $target, 'k' => $file['key'], 'x' => time() + self::TTL]);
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
     * "Concluir edição": pede ao ONLYOFFICE que salve agora (forcesave) e espera o callback gravar o arquivo.
     *
     * @return array{saved: bool}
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
            return ['saved' => true];
        }
        if ($error !== 0) {
            return ['saved' => false];
        }
        $deadline = $since + self::FINISH_WAIT;
        while (microtime(true) < $deadline) {
            $saved = Cache::get(self::savedKey($tenantId, $key));
            if (is_numeric($saved) && (float) $saved >= $since) {
                return ['saved' => true];
            }
            usleep(400_000);
        }

        return ['saved' => false];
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
     * ONLYOFFICE e substitui o arquivo original. Responde sempre `{"error":0}`: um erro aqui faria o ONLYOFFICE tentar
     * de novo sem parar; a falha fica no log.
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
        if (! in_array($status, [2, 6], true)) {
            // 4: fecharam sem alterar. A sessão acabou: a próxima abertura usa a chave do arquivo atual.
            if ($status === 4) {
                $this->closeSession($session, $key);
            }

            return ['error' => 0];
        }
        try {
            $bytes = $this->fetchResult((string) ($data['url'] ?? ''));
            $hashKey = self::hashKey($session['t'], $key);
            if (Cache::get($hashKey) !== hash('sha256', $bytes)) {
                $this->asMember($session, fn () => $this->save($session, $key, $bytes));
                Cache::put($hashKey, hash('sha256', $bytes), self::TTL);
            }
            Cache::put(self::savedKey($session['t'], $key), microtime(true), self::TTL);
            if ($status === 2) {
                $this->closeSession($session, $key);
            }
        } catch (Throwable $e) {
            Log::error('DocEditor: não foi possível gravar a edição.', ['target' => $session['g'], 'status' => $status, 'error' => $e->getMessage()]);
        }

        return ['error' => 0];
    }

    /** Grava a edição por cima do original, já no contexto de quem abriu. */
    private function save(array $session, string $key, string $bytes): void
    {
        self::assertWritableTenant($session['t']);
        $target = $this->sessionTarget($session, $key);
        $file = $this->file($target);
        if (! $file['canEdit']) {
            throw Errors::forbidden();
        }
        switch ($target['type']) {
            case 'document':
                $this->documents->replaceFromEditor($target['id'], $bytes);
                $newKey = $this->file($target)['key'];
                break;
            case 'activityAttachment':
                $this->activityAttachments->replaceFromEditor($target['id'], (string) $target['attachmentId'], $bytes);
                $newKey = $this->file($target)['key'];
                break;
            case 'entryAttachment':
                $newKey = $this->entries->replaceAttachmentFromEditor($target['id'], $this->currentKey($session, $key), $bytes);
                break;
            default:
                $newKey = $this->billing->replaceAttachmentFromEditor($target['id'], $this->currentKey($session, $key), $bytes);
        }
        // A sessão continua com a mesma chave do ONLYOFFICE: quem abrir o arquivo novo entra nela.
        Cache::put(self::aliasKey($session['t'], $newKey), $key, self::TTL);
        Cache::put(self::currentFileKey($session['t'], $key), $newKey, self::TTL);
    }

    /** Chave atual do anexo de lançamento ou despesa: a do último salvamento desta sessão ou a da abertura. */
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
            throw new \RuntimeException('O arquivo salvo passa de 25 MB.');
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
        $member = Ctx::member();

        return match ($target['type']) {
            'document' => $this->documents->editorFile($target['id']),
            'activityAttachment' => $this->activityAttachments->editorFile($target['id'], (string) $target['attachmentId']),
            'entryAttachment' => Permissions::can($member, 'financial.access')
                ? $this->entries->editorFile($target['id'], $target['attachmentId'] ?? $target['index'])
                : throw Errors::forbidden(),
            'expenseAttachment' => Permissions::can($member, 'honoraries.access')
                ? (function () use ($target) {
                    FeatureAccess::require('billing', Ctx::tenantId());

                    return $this->billing->editorFile($target['id'], (int) $target['index']);
                })()
                : throw Errors::forbidden(),
            default => throw Errors::notFound(),
        };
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

    /** @return array{t: string, u: string, g: array, k: string, x: int}|null */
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

    private static function hashKey(string $tenantId, string $key): string
    {
        return "docEditor:hash:$tenantId:$key";
    }
}
