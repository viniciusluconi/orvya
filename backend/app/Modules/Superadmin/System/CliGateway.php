<?php

namespace App\Modules\Superadmin\System;

use App\Core\Context\Ctx;
use App\Core\Http\Middleware\AuthGuard;
use App\Core\Services\AuditService;
use App\Core\Services\MailTemplates;
use App\Core\Services\SettingsService;
use App\Core\Shared\Permissions;
use App\Core\Support\Network;
use App\Models\InstallationState;
use App\Models\Session;
use App\Models\User;
use App\Modules\Subscription\TenantLifecycleService;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

/**
 * Super Admin › CLI (docs/modulos/cli.md): o terminal do root no servidor. Quem o abre é o serviço do host
 * (scripts/cli/gateway.py), e a senha do root e o que se digita vão do navegador direto a ele, sem passar por aqui. O app só
 * assina o ingresso de quem pode abrir a conexão, responde ao serviço se a pessoa ainda pode estar lá e registra quem entrou,
 * quem errou a senha e quem saiu. A chave das assinaturas é criada pelo instalador (scripts/install-cli-agent.sh).
 */
class CliGateway
{
    /** A mesma do serviço, do agente e da página: diferente dela, o servidor precisa do instalador de novo. */
    public const VERSION = 1;

    /** O WebSocket: o nginx do host o entrega ao serviço, e ele nunca chega ao app. */
    public const PATH = '/superadmin/cli/servidor';

    public const HEADER = 'X-Orvya-CLI';

    /** Validade do ingresso e a folga entre os relógios, em segundos. */
    public const TICKET_SECONDS = 60;

    protected const CLOCK = 120;

    /** O que o serviço avisa. Encerrados sem a pessoa pedir: cli.expired nas Atividades. */
    public const EVENTS = ['opened', 'denied', 'blocked', 'closed'];

    protected const REASONS = [
        'expired' => 'ninguém voltou aos terminais',
        'restart' => 'o serviço da CLI reiniciou',
        'lost' => 'a sessão do root terminou no servidor',
    ];

    /** @param  string|null  $file  o que o instalador deixou para o app: a chave e a versão */
    public function __construct(
        protected HostBridge $bridge,
        protected AuditService $audit,
        protected SettingsService $settings,
        protected TenantLifecycleService $lifecycle,
        protected ?string $file = null,
    ) {}

    /** @return array{key: string, version: int}|null */
    protected function installed(): ?array
    {
        $data = json_decode((string) @file_get_contents($this->file ?? $this->bridge->dir('cli/gateway.json')), true);

        return is_array($data) && is_string($data['key'] ?? null) && strlen($data['key']) >= 32 ? ['key' => $data['key'], 'version' => (int) ($data['version'] ?? 0)] : null;
    }

    /** `missing`: falta instalar; `outdated`: falta instalar de novo; `ready`. */
    public function state(): string
    {
        $installed = $this->installed();

        return match (true) {
            $installed === null => 'missing',
            $installed['version'] !== self::VERSION => 'outdated',
            default => 'ready',
        };
    }

    protected function sign(string $kind, string $text): string
    {
        return hash_hmac('sha256', $kind.'.'.$text, $this->installed()['key'] ?? Str::random(64));
    }

    /**
     * Ingresso para abrir uma conexão: vale por um minuto, uma vez só. Leva o ID da pessoa e uma referência da sessão dela
     * (nunca o ID da sessão), que o serviço devolve nas conferências.
     */
    public function ticket(string $userId, string $sessionId): string
    {
        $session = Str::random(40);
        $this->remember($session, $sessionId);
        $payload = rtrim(strtr(base64_encode((string) json_encode([
            'user' => $userId, 'session' => $session, 'id' => Str::random(32), 'until' => Carbon::now()->getTimestamp() + self::TICKET_SECONDS,
        ])), '+/', '-_'), '=');

        return "ticket.{$payload}.{$this->sign('ticket', $payload)}";
    }

    protected function remember(string $session, string $id): void
    {
        Cache::put("cli:session:{$session}", $id, Carbon::now()->addDay());
    }

    /**
     * O pedido do serviço, com a assinatura, a hora e o código conferidos: cada um vale uma vez. Sem isso, null.
     *
     * @return array{code: string, event: string, user: string, session: string, data: array<string, mixed>}|null
     */
    public function read(Request $request): ?array
    {
        [$at, $code, $signature] = array_pad(explode('.', (string) $request->header(self::HEADER), 3), 3, '');
        if ($this->installed() === null || ! ctype_digit($at) || abs(Carbon::now()->getTimestamp() - (int) $at) > self::CLOCK || strlen($code) < 16
            || ! hash_equals($this->sign('event', "{$at}.{$code}.{$request->getContent()}"), $signature)) {
            return null;
        }
        $body = json_decode($request->getContent(), true);
        $text = static fn (string $key): string => is_array($body) && is_string($body[$key] ?? null) ? $body[$key] : '';

        return is_array($body) ? ['code' => $code, 'event' => $text('event'), 'user' => $text('user'), 'session' => $text('session'), 'data' => (array) ($body['data'] ?? [])] : null;
    }

    /** Se a pessoa tem a CLI: ligada para ela na Equipe Superadmin, com permissão de escrita na área Operação. */
    public static function granted(User $user): bool
    {
        $first = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
        $access = ['platformAreas' => $user->platformAreas ?? [], 'isPrimarySuperAdmin' => $first === $user->id];

        return $user->cliAccess && Permissions::hasPlatformPermission($user->platformRole, 'platform.ops.write', $access) && Permissions::hasPlatformArea($access, 'OPERATIONS');
    }

    /**
     * Se a pessoa ainda pode estar na CLI: na equipe, com a CLI ligada, na mesma sessão do navegador, fora do "Entrar como"
     * e num endereço aceito pela lista de IPs do painel.
     */
    public function allows(User $user, string $session, ?string $ip): bool
    {
        $id = Cache::get("cli:session:{$session}");
        if (! is_string($id) || ! $user->isActive || ! self::granted($user)) {
            return false;
        }
        $now = Carbon::now();
        $found = Session::admin()->find($id);
        if (! $found || $found->userId !== $user->id || $found->kind !== 'APP' || $found->impersonatedBy || $found->revokedAt
            || $found->expiresAt->lte($now) || $found->absoluteExpiresAt->lte($now)) {
            return false;
        }
        $security = $this->settings->get('security', []);
        $security = is_array($security) ? $security : [];
        if (! Network::ipAllowed($ip, $security['superadminIpAllowlist'] ?? null) || ! AuthGuard::operationsAllowed($security)) {
            return false;
        }
        $this->remember($session, $id);

        return true;
    }

    /**
     * Registra nas Atividades o que aconteceu na CLI, nunca o que foi digitado, e avisa por e-mail os outros da equipe quando
     * alguém abre os terminais e a equipe toda quando a senha do root é errada demais.
     *
     * @param  array<string, mixed>  $data
     */
    public function record(User $user, string $event, array $data): void
    {
        $context = Ctx::get();
        $context->userId = $user->id;
        $context->userName = $user->name;
        $context->platformRole = $user->platformRole;
        $time = isset($data['seconds']) ? ['tempo' => self::duration((int) $data['seconds'])] : [];
        $reason = self::REASONS[$data['reason'] ?? ''] ?? null;
        $again = (bool) ($data['again'] ?? false);
        [$action, $after] = match (true) {
            $event === 'opened' => ['cli.opened', $again ? ['terminais' => 'os que já estavam abertos'] : null],
            $event === 'denied' => ['cli.denied', ['tentativas_que_sobram' => (int) ($data['left'] ?? 0)]],
            $event === 'blocked' => ['cli.blocked', null],
            $reason !== null => ['cli.expired', $time + ['motivo' => $reason]],
            default => ['cli.closed', $time ?: null],
        };
        $this->audit->log(['action' => $action, 'entity' => 'System', 'entityId' => 'cli', 'tenantId' => null, 'after' => $after]);
        // Quem volta aos mesmos terminais (tela bloqueada, página recarregada) não gera outro e-mail: a entrada já foi avisada.
        if ($event === 'opened' && ! $again) {
            $this->notify('Entrada na CLI do servidor — Orvya', 'Entrada na CLI do servidor', "{$user->name} ({$user->email}) entrou no servidor como root pela CLI do Super Admin.", $user->id);
        } elseif ($event === 'blocked') {
            $this->notify('CLI do servidor fechada por 15 minutos — Orvya', 'Senha do root errada demais', "A senha do root foi errada vezes demais na CLI do Super Admin, que ficou 15 minutos fechada. Quem tentou: {$user->name} ({$user->email}).");
        }
    }

    private function notify(string $subject, string $title, string $text, ?string $except = null): void
    {
        $this->lifecycle->notifySuperAdmins('cli.alert', $subject, $title, '<p>'.MailTemplates::escapeHtml($text).'</p><p>Se não reconhece este acesso, confira as Atividades do painel e troque a senha do root do servidor.</p>', exceptUserId: $except);
    }

    protected static function duration(int $seconds): string
    {
        $minutes = max(1, intdiv($seconds, 60));

        return $minutes < 60 ? "{$minutes} min" : intdiv($minutes, 60).' h'.($minutes % 60 ? ' '.($minutes % 60).' min' : '');
    }
}
