<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Models\PushDevice;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Alerts\ApnsClient;
use App\Modules\Alerts\FcmClient;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Throwable;

/**
 * Diagnóstico dos aparelhos do usuário na ficha do Super Admin (inspirado no `super_admin/user_diagnostics` do Chatwoot):
 * os registros de push (`PushDevice`) do app do iPhone (APNs) e do Android (FCM), com o envio de uma notificação de teste
 * e a remoção do registro. O token nunca sai inteiro: só o final, o bastante para cruzar com um log do provedor.
 */
class UserDevicesService
{
    /** Teste a todos: limite de aparelhos por chamada. */
    private const MAX_TEST = 20;

    public function __construct(private AuditService $audit, private ApnsClient $apns, private FcmClient $fcm) {}

    /** @return array{providers: array{apns: bool, fcm: bool}, devices: list<array<string, mixed>>} */
    public function list(string $userId): array
    {
        $this->user($userId);
        $devices = PushDevice::admin()->with('session:id,tenantId,lastSeenAt,expiresAt,absoluteExpiresAt,revokedAt,impersonatedBy')
            ->where('userId', $userId)->orderBy('lastSeenAt', 'desc')->orderBy('id')->get();
        $tenants = Tenant::admin()->whereIn('id', $devices->pluck('session.tenantId')->filter()->unique()->all())->get(['id', 'name'])->keyBy('id');
        $now = Carbon::now();

        return [
            'providers' => ['apns' => $this->apns->configured(), 'fcm' => $this->fcm->configured()],
            'devices' => $devices->map(static function (PushDevice $d) use ($tenants, $now) {
                $s = $d->session;
                $state = ! $s ? 'none' : ($s->revokedAt ? 'revoked' : ($s->expiresAt <= $now || $s->absoluteExpiresAt <= $now ? 'expired' : 'active'));

                return [
                    'id' => $d->id,
                    'platform' => $d->platform,
                    'environment' => $d->environment,
                    'appVersion' => $d->appVersion,
                    'tokenTail' => '…'.substr($d->token, -6),
                    'createdAt' => $d->createdAt,
                    'lastSeenAt' => $d->lastSeenAt,
                    'session' => $s ? [
                        'id' => substr($s->id, 0, 16),
                        'state' => $state,
                        'tenantName' => $s->tenantId ? $tenants->get($s->tenantId)?->name : null,
                        'lastSeenAt' => $s->lastSeenAt,
                        'impersonation' => (bool) $s->impersonatedBy,
                    ] : null,
                ];
            })->values()->all(),
        ];
    }

    /**
     * Envia uma notificação de teste a um aparelho (`$deviceId`) ou a todos os do usuário. Não remove registros: o
     * resultado mostra o que o provedor respondeu (token inválido inclusive) e quem opera decide.
     *
     * @return array{ok: int, failed: int, results: list<array{deviceId: string, ok: bool, message: string}>}
     */
    public function test(string $userId, ?string $deviceId = null): array
    {
        $user = $this->user($userId, manage: true);
        $query = PushDevice::admin()->with('session:id,tenantId')->where('userId', $userId)->orderBy('lastSeenAt', 'desc');
        if ($deviceId !== null && $deviceId !== '') {
            $query->where('id', $deviceId);
        }
        $devices = $query->limit(self::MAX_TEST)->get();
        if ($devices->isEmpty()) {
            throw Errors::notFound('Nenhum aparelho registrado para enviar o teste.', 'PUSH_DEVICE_NOT_FOUND');
        }
        $results = [];
        foreach ($devices as $device) {
            [$ok, $message] = $device->platform === 'ANDROID' ? $this->testAndroid($device, $user) : $this->testIos($device);
            $results[] = ['deviceId' => $device->id, 'ok' => $ok, 'message' => $message];
        }
        $ok = count(array_filter($results, static fn ($r) => $r['ok']));
        $this->audit->log(['action' => 'user.devices.test', 'entity' => 'User', 'entityId' => $userId, 'tenantId' => null, 'after' => [
            'devices' => array_map(static fn ($r) => ['id' => $r['deviceId'], 'ok' => $r['ok'], 'message' => $r['message']], $results),
        ]]);

        return ['ok' => $ok, 'failed' => count($results) - $ok, 'results' => $results];
    }

    public function remove(string $userId, string $deviceId): array
    {
        $this->user($userId, manage: true);
        $device = PushDevice::admin()->where('userId', $userId)->where('id', $deviceId)->first();
        if (! $device) {
            throw Errors::notFound('Aparelho não encontrado.', 'PUSH_DEVICE_NOT_FOUND');
        }
        PushDevice::admin()->where('id', $device->id)->delete();
        $this->audit->log(['action' => 'user.device.remove', 'entity' => 'User', 'entityId' => $userId, 'tenantId' => null, 'before' => [
            'id' => $device->id, 'platform' => $device->platform, 'environment' => $device->environment, 'appVersion' => $device->appVersion,
        ]]);

        return ['removed' => 1];
    }

    private function user(string $id, bool $manage = false): User
    {
        $u = User::admin()->find($id);
        if (! $u) {
            throw Errors::notFound('Usuário não encontrado.', 'USER_NOT_FOUND');
        }
        $c = Ctx::get();
        if ($manage && $u->platformRole !== 'NONE' && ! Permissions::hasPlatformPermission($c->platformRole, 'platform.superadmins.manage', ['platformAreas' => $c->platformAreas ?? [], 'isPrimarySuperAdmin' => $c->isPrimarySuperAdmin])) {
            throw Errors::forbidden('Somente superadministradores com acesso total podem gerenciar contas de plataforma.');
        }

        return $u;
    }

    /** @return array{0: bool, 1: string} */
    private function testIos(PushDevice $device): array
    {
        if (! $this->apns->configured()) {
            return [false, 'APNs não configurado.'];
        }
        $payload = ['aps' => [
            'alert' => ['title' => 'Teste do Orvya', 'body' => 'Notificação de teste enviada pelo Super Admin em '.SuperadminUtil::brDateTime(Carbon::now()).'.'],
            'sound' => 'default',
        ]];
        try {
            $r = $this->apns->send($device->environment, $device->token, $payload, 'diagnostico-'.$device->id);
        } catch (Throwable $e) {
            return [false, $e->getMessage()];
        }

        return $r['status'] === 200
            ? [true, 'Aceito pelo APNs.']
            : [false, 'APNs recusou (HTTP '.$r['status'].($r['reason'] ? ', '.$r['reason'] : '').').'];
    }

    /** @return array{0: bool, 1: string} */
    private function testAndroid(PushDevice $device, User $user): array
    {
        if (! $this->fcm->configured()) {
            return [false, 'FCM não configurado.'];
        }
        // O app só mostra o push com `alertId` e o `userId` de quem está conectado; o texto no aparelho é o genérico.
        try {
            $outcome = $this->fcm->send($device->token, ['alertId' => 'diagnostico-'.Str::lower(Str::random(12)), 'tenantId' => (string) ($device->session?->tenantId ?? ''), 'userId' => $user->id]);
        } catch (Throwable $e) {
            return [false, $e->getMessage()];
        }

        return $outcome === 'sent' ? [true, 'Aceito pelo FCM.'] : [false, 'FCM: token não registrado (UNREGISTERED).'];
    }
}
