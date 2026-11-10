<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\PasswordResetToken;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Auth\AuthService;
use App\Modules\Tenants\TenantsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

require_once __DIR__.'/AcessoDoubles.php';

/** Fixtures dos testes de acesso: escritório provisionado como no `helpers.ts` e leitura dos e-mails sintéticos. */
trait AcessoFixtures
{
    /** @return array{user: User, tenant: Tenant, email: string, agent: AcessoAgent} */
    private function escritorio(array $opts = []): array
    {
        $email = 'owner-'.self::uid().'@teste.local';
        $user = User::admin()->create(['email' => $email, 'name' => 'Titular '.self::uid(), 'passwordHash' => AuthService::hashPassword($opts['password'] ?? self::PASSWORD), 'passwordChangedAt' => Carbon::now()]);
        UserPreference::admin()->create(AuthService::defaultPreferences($user->id));
        $tenant = app(TenantsService::class)->createStandalone([
            'name' => $opts['name'] ?? 'Escritório '.self::uid(),
            'planCode' => $opts['planCode'] ?? 'VIP',
            'complimentary' => $opts['complimentary'] ?? true,
            'owner' => ['userId' => $user->id],
        ]);
        $agent = AcessoAgent::guest($this);
        $agent->login($email, $opts['password'] ?? self::PASSWORD)->assertOk();

        return ['user' => $user, 'tenant' => $tenant, 'email' => $email, 'agent' => $agent];
    }

    /** @return array{user: User, email: string, agent: AcessoAgent} */
    private function membro(string $tenantId, string $profile, array $flags = []): array
    {
        $email = strtolower($profile).'-'.self::uid().'@teste.local';
        $user = User::admin()->create(['email' => $email, 'name' => 'Membro '.self::uid(), 'passwordHash' => AuthService::hashPassword(self::PASSWORD), 'passwordChangedAt' => Carbon::now(), 'lastTenantId' => $tenantId]);
        UserPreference::admin()->create(AuthService::defaultPreferences($user->id));
        Membership::admin()->create(['tenantId' => $tenantId, 'userId' => $user->id, 'profile' => $profile, 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()] + $flags);
        $agent = AcessoAgent::guest($this);
        $agent->login($email)->assertOk();

        return ['user' => $user, 'email' => $email, 'agent' => $agent];
    }

    /** @return array{user: User, email: string, agent: AcessoAgent} */
    private function superAdmin(string $role = 'SUPER_ADMIN', ?array $areas = null): array
    {
        $email = 'sa-'.self::uid().'@teste.local';
        $user = User::admin()->create(['email' => $email, 'name' => 'Super '.self::uid(), 'passwordHash' => AuthService::hashPassword(self::PASSWORD), 'passwordChangedAt' => Carbon::now(), 'platformRole' => $role] + ($areas !== null ? ['platformAreas' => $areas] : []));
        $agent = AcessoAgent::guest($this);
        $agent->login($email)->assertOk();

        return ['user' => $user, 'email' => $email, 'agent' => $agent];
    }

    private function ultimoEmail(string $to, string $template): OutboundMessage
    {
        return OutboundMessage::admin()->where('to', $to)->where('template', $template)->orderByDesc('createdAt')->orderByDesc('id')->firstOrFail();
    }

    private function codigoEnviado(string $to, string $template): string
    {
        $this->assertSame(1, preg_match('/\b(\d{6})\b/', (string) $this->ultimoEmail($to, $template)->payload['text'], $m), 'E-mail sem código');

        return $m[1];
    }

    private function tokenDeConvite(string $to, string $template = 'membership.invite'): string
    {
        $this->assertSame(1, preg_match('#/invite/([A-Za-z0-9_-]+)#', (string) $this->ultimoEmail($to, $template)->payload['html'], $m), 'E-mail sem convite');

        return $m[1];
    }

    private function tokenDeReset(string $userId): string
    {
        $token = 'reset-'.self::uid().'-'.self::uid();
        PasswordResetToken::admin()->create(['userId' => $userId, 'tokenHash' => Crypto::sha256($token), 'expiresAt' => Carbon::now()->addMinutes(10)]);

        return $token;
    }

    private function conviteDe(string $tenantId, string $userId, ?string $token = null): array
    {
        $token ??= 'invite-'.Str::random(16);
        $row = Membership::admin()->create(['tenantId' => $tenantId, 'userId' => $userId, 'profile' => 'COLLABORATOR', 'status' => 'INVITED', 'inviteTokenHash' => Crypto::sha256($token), 'inviteExpiresAt' => Carbon::now()->addMinutes(10)]);

        return ['token' => $token, 'membership' => $row];
    }
}
