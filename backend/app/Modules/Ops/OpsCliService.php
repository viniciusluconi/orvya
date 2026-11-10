<?php

namespace App\Modules\Ops;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Services\RateLimitService;
use App\Core\Services\SessionService;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\CliTerminal;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;

/**
 * Abas, tickets e imagens do terminal do Super Admin (cli.service.ts). O WebSocket e o SSH ficam em services/engine (módulo
 * terminal), que consome o ticket gravado aqui e tem a allowlist dos comandos remotos.
 */
class OpsCliService
{
    public const CLI_SOCKET_PATH = '/api/v1/superadmin/ops/cli/socket';

    private const MAX_IMAGE_BYTES = 10485760;

    public function __construct(
        private AuditService $audit,
        private RateLimitService $rate,
        private SessionService $sessions,
        private EngineClient $engine,
    ) {}

    public static function sessionNameFor(string $userId, string $tabId = 'default'): string
    {
        $seed = $tabId === 'default' ? $userId : json_encode([$userId, $tabId], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        return 'orvya-cli-'.substr(hash('sha256', $seed), 0, 32);
    }

    /** @return array{extension: string, mimeType: string}|null */
    private static function imageFormat(string $data): ?array
    {
        if (str_starts_with($data, hex2bin('89504e470d0a1a0a'))) {
            return ['extension' => 'png', 'mimeType' => 'image/png'];
        }
        if (str_starts_with($data, hex2bin('ffd8ff'))) {
            return ['extension' => 'jpg', 'mimeType' => 'image/jpeg'];
        }
        if (in_array(substr($data, 0, 6), ['GIF87a', 'GIF89a'], true)) {
            return ['extension' => 'gif', 'mimeType' => 'image/gif'];
        }
        if (substr($data, 0, 4) === 'RIFF' && substr($data, 8, 4) === 'WEBP') {
            return ['extension' => 'webp', 'mimeType' => 'image/webp'];
        }

        return null;
    }

    /** Sem CLI_SSH_CONFIG ou sem arquivos, o engine responde 503 CLI_NOT_CONFIGURED: terminal desativado. */
    private function connection(): void
    {
        $this->engine->json('/v1/terminal/status');
    }

    private function authorized(RequestCtx $context): bool
    {
        return $context->sessionId !== null && $context->userId !== null
            && $this->sessions->canPlatformStream($context->sessionId, $context->userId, 'platform.ops.write', []);
    }

    private function requireAccess(): string
    {
        $context = Ctx::get();
        if (! $context->userId || ! $context->sessionId || $context->impersonatedBy || ! $this->authorized($context)) {
            throw Errors::forbidden();
        }

        return $context->userId;
    }

    /** Sessão do painel, sem impersonação. @return RequestCtx */
    private function requireSession(): RequestCtx
    {
        $context = Ctx::get();
        if (! $context->sessionId || $context->impersonatedBy || ! $this->authorized($context)) {
            throw Errors::forbidden();
        }

        return $context;
    }

    private function ensureDefault(string $userId): void
    {
        // O registro encerrado é mantido: listar nunca recria uma aba fechada.
        CliTerminal::insertRows([['userId' => $userId, 'id' => 'default', 'name' => 'Terminal 1']], 'admin', true);
    }

    private function find(string $userId, string $id): ?CliTerminal
    {
        return CliTerminal::admin()->where('userId', $userId)->where('id', $id)->first();
    }

    private function tabFor(string $userId, mixed $value = 'default'): CliTerminal
    {
        $id = Controller::validated(Schemas::tabId(), $value);
        $tab = $this->find($userId, $id);
        if (! $tab || $tab->closedAt) {
            throw Errors::notFound('Aba do terminal não encontrada.');
        }
        if ($tab->closing) {
            throw Errors::conflict('CLI_TAB_CLOSING', 'Esta aba está sendo encerrada. Tente fechar a aba novamente.');
        }

        return $tab;
    }

    public function tabs(): array
    {
        $userId = $this->requireAccess();
        $this->ensureDefault($userId);
        $tabs = CliTerminal::admin()->where('userId', $userId)->whereNull('closedAt')->orderBy('createdAt')->orderBy('id')->get(['id', 'name', 'closing']);

        return ['tabs' => $tabs->map(static fn ($t) => ['id' => $t->id, 'name' => $t->name, 'closing' => $t->closing])->all(), 'maxTabs' => (int) config('orvya.cli.max_tabs')];
    }

    public function createTab(): array
    {
        $userId = $this->requireAccess();
        $this->rate->hit("ops:cli:tabs:$userId", 30, 60);
        $this->ensureDefault($userId);
        $max = (int) config('orvya.cli.max_tabs');
        $tab = Db::adminTx(static function () use ($userId, $max) {
            // Serializa criações em todos os workers, inclusive quando ainda não há abas.
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtext(?))', ["cli-tabs:$userId"]);
            $names = CliTerminal::admin()->where('userId', $userId)->whereNull('closedAt')->pluck('name')->all();
            if (count($names) >= $max) {
                throw Errors::rule('CLI_TAB_LIMIT', "Limite de $max abas atingido.");
            }
            $number = 1;
            while (in_array("Terminal $number", $names, true)) {
                $number++;
            }
            $id = (string) Str::uuid();
            CliTerminal::insertRows([['userId' => $userId, 'id' => $id, 'name' => "Terminal $number"]], 'admin');

            return ['id' => $id, 'name' => "Terminal $number", 'closing' => false];
        });
        $this->audit->log(['action' => 'ops.cli.tab.create', 'entity' => 'Server', 'entityId' => 'primary', 'tenantId' => null, 'after' => ['tabId' => $tab['id']]]);

        return $tab;
    }

    public function renameTab(mixed $id, mixed $name): array
    {
        $userId = $this->requireAccess();
        $tab = $this->tabFor($userId, $id);
        $valid = Controller::validated(Schemas::tabName(), $name);
        $count = CliTerminal::admin()->where('userId', $userId)->where('id', $tab->id)->where('closing', false)->whereNull('closedAt')->update(['name' => $valid]);
        if (! $count) {
            throw Errors::notFound('Aba do terminal não encontrada.');
        }
        $this->audit->log(['action' => 'ops.cli.tab.rename', 'entity' => 'Server', 'entityId' => 'primary', 'tenantId' => null, 'after' => ['tabId' => $tab->id]]);

        return ['ok' => true];
    }

    public function closeTab(mixed $value): array
    {
        $userId = $this->requireAccess();
        $id = Controller::validated(Schemas::tabId(), $value);
        $tab = $this->find($userId, $id);
        if (! $tab) {
            throw Errors::notFound('Aba do terminal não encontrada.');
        }
        if ($tab->closedAt) {
            return ['ok' => true];
        }
        // Se o SSH falhar, mantém closing e permite repetir o fechamento, sem reabrir o shell.
        CliTerminal::admin()->where('userId', $userId)->where('id', $id)->update(['closing' => true]);
        $this->remoteCommand('orvya-cli-close '.self::sessionNameFor($userId, $id));
        CliTerminal::admin()->where('userId', $userId)->where('id', $id)->update(['closedAt' => Carbon::now()]);
        $this->audit->log(['action' => 'ops.cli.tab.close', 'entity' => 'Server', 'entityId' => 'primary', 'tenantId' => null, 'after' => ['tabId' => $id]]);

        return ['ok' => true];
    }

    public function ticket(mixed $value = 'default'): array
    {
        $context = Ctx::get();
        $access = ['platformAreas' => $context->platformAreas ?? [], 'isPrimarySuperAdmin' => $context->isPrimarySuperAdmin];
        if (! Permissions::hasPlatformPermission($context->platformRole, 'platform.ops.write', $access) || $context->impersonatedBy || ! $context->sessionId) {
            throw Errors::forbidden();
        }
        $this->rate->hit('ops:cli:'.Ctx::userId(), max(10, (int) config('orvya.cli.max_connections') * 2), 60);
        if (! $this->authorized($context)) {
            throw Errors::forbidden();
        }
        $this->connection();
        $this->ensureDefault($context->userId);
        $tabId = $this->tabFor($context->userId, $value)->id;
        $ticket = bin2hex(random_bytes(32));
        // O prefixo da conexão é o mesmo REDIS_KEY_PREFIX do engine, que consome com GETDEL.
        Redis::connection()->client()->setex("ops:cli:ticket:$ticket", 30, json_encode(['context' => self::contextPayload($context), 'tabId' => $tabId], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));

        return ['ticket' => $ticket, 'socketPath' => self::CLI_SOCKET_PATH];
    }

    /** Campos que o engine usa para autorizar e auditar a conexão. */
    private static function contextPayload(RequestCtx $c): array
    {
        return ['requestId' => $c->requestId, 'ip' => $c->ip, 'userAgent' => $c->userAgent, 'userId' => $c->userId, 'userName' => $c->userName, 'platformRole' => $c->platformRole, 'platformAreas' => $c->platformAreas, 'isPrimarySuperAdmin' => $c->isPrimarySuperAdmin, 'sessionId' => $c->sessionId, 'impersonatedBy' => $c->impersonatedBy];
    }

    public function uploadImage(?UploadFile $file): array
    {
        $context = $this->requireSession();
        if (! $file || $file->buffer === '' || strlen($file->buffer) > self::MAX_IMAGE_BYTES) {
            throw Errors::rule('CLI_IMAGE_SIZE', 'Envie uma imagem de até 10 MB.');
        }
        $data = $file->buffer;
        $format = self::imageFormat($data);
        if (! $format || $format['mimeType'] !== $file->mimetype) {
            throw Errors::rule('CLI_IMAGE_FORMAT', 'Cole uma imagem PNG, JPG, WEBP ou GIF válida.');
        }
        $this->rate->hit("ops:cli:image:{$context->userId}", 10, 60);
        $output = $this->remoteCommand("orvya-cli-upload {$format['extension']} ".strlen($data), $data);
        $path = Js::trim($output);
        if (preg_match('/^\/tmp\/orvya-cli-image-[A-Za-z0-9_-]+\/image\.'.$format['extension'].'$/D', $path) !== 1) {
            throw Errors::upstream('A VPS retornou um caminho de imagem inválido.');
        }
        $this->audit->log(['action' => 'ops.cli.image.upload', 'entity' => 'Server', 'entityId' => 'primary', 'tenantId' => null, 'after' => ['path' => $path, 'size' => strlen($data), 'mimeType' => $format['mimeType']]]);

        return ['path' => $path];
    }

    /** @return array{data: string, mimeType: string} */
    public function previewImage(mixed $path, mixed $value = 'default'): array
    {
        $context = $this->requireSession();
        if (! is_string($path) || strlen($path) > 4096 || preg_match('/[\x00-\x1f\x7f]/', $path) === 1 || preg_match('/\.(png|jpe?g|webp|gif)$/iD', $path) !== 1) {
            throw Errors::rule('CLI_IMAGE_PATH', 'Informe o caminho de uma imagem PNG, JPG, WEBP ou GIF.');
        }
        $this->rate->hit("ops:cli:preview:{$context->userId}", 60, 60);
        $this->ensureDefault($context->userId);
        $tab = $this->tabFor($context->userId, $value);
        $encoded = rtrim(strtr(base64_encode($path), '+/', '-_'), '=');
        $data = $this->remoteCommand('orvya-cli-image '.self::sessionNameFor($context->userId, $tab->id)." $encoded");
        $format = self::imageFormat($data);
        if (! $format) {
            throw Errors::rule('CLI_IMAGE_FORMAT', 'O arquivo informado não é uma imagem compatível.');
        }

        return ['data' => $data, 'mimeType' => $format['mimeType']];
    }

    /** Comandos fixos do versionamento; a autorização pertence à configuração da plataforma. */
    public function appVersionHost(?string $id = null, ?string $version = null): mixed
    {
        if ($id !== null && (preg_match('/^[a-f0-9]{32}$/D', $id) !== 1 || ! $version || preg_match('/^[A-Za-z0-9][A-Za-z0-9.-]{0,19}$/D', $version) !== 1)) {
            throw Errors::field('value.version', 'Versão inválida para a imagem.');
        }
        $output = $this->remoteCommand($id ? "orvya-app-version-start $id $version" : 'orvya-app-version-check');
        $parsed = json_decode($output, true);
        if (json_last_error() !== JSON_ERROR_NONE) {
            throw Errors::upstream('O host não retornou o estado da atualização da versão.');
        }

        return $parsed;
    }

    /** O SSH fica no engine, sem PTY; a saída volta em base64. */
    private function remoteCommand(string $command, ?string $input = null): string
    {
        $response = $this->engine->json('/v1/terminal/exec', ['command' => $command] + ($input !== null ? ['inputBase64' => base64_encode($input)] : []), 40);

        return (string) base64_decode((string) ($response['outputBase64'] ?? ''), true);
    }
}
