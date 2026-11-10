<?php

namespace Tests;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\Session;
use App\Models\TaskList;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Carbon;

/**
 * Base dos testes de API. Nunca truncar tabelas: cada cenário cria dados únicos, como na suíte original.
 * Prepare o banco uma vez com `php artisan orvya:test-db` (DB_DATABASE=orvya_test).
 */
abstract class TestCase extends BaseTestCase
{
    public const PASSWORD = 'Senha-Teste-Segura-2026';

    protected function setUp(): void
    {
        parent::setUp();
        Ctx::enter(new RequestCtx('test'));
    }

    public static function uid(): string
    {
        return bin2hex(random_bytes(4));
    }

    /** Sessão real no banco, com o mesmo cookie opaco usado no login. */
    protected function clientFor(string $userId, ?string $tenantId, string $kind = 'APP'): ApiClient
    {
        $token = Crypto::token(32);
        $now = Carbon::now();
        Session::admin()->create([
            'id' => Crypto::sha256($token), 'kind' => $kind, 'userId' => $userId, 'tenantId' => $tenantId,
            'expiresAt' => $now->copy()->addHours(12), 'absoluteExpiresAt' => $now->copy()->addDay(),
        ]);

        return new ApiClient($this, $token, $userId, (string) $tenantId);
    }

    /** @return array{client: ApiClient, user: User, tenant: Tenant, email: string} */
    protected function createTenantWithOwner(array $opts = []): array
    {
        $email = 'owner-'.self::uid().'@teste.local';
        $user = User::admin()->create(['email' => $email, 'name' => 'Titular '.self::uid(), 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now()]);
        $slug = 'esc-'.self::uid();
        $tenant = Tenant::admin()->create(['name' => $opts['name'] ?? 'Escritório '.self::uid(), 'slug' => $slug, 'status' => 'ACTIVE', 'ownerUserId' => $user->id]);
        Membership::admin()->create(['tenantId' => $tenant->id, 'userId' => $user->id, 'profile' => 'COORDINATOR', 'isAdmin' => true, 'canAccessFinancial' => true, 'canAccessHonoraries' => true, 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        TaskList::admin()->create(['tenantId' => $tenant->id, 'ownerId' => $user->id, 'name' => 'Lista de tarefas', 'isDefault' => true]);

        return ['client' => $this->clientFor($user->id, $tenant->id), 'user' => $user, 'tenant' => $tenant, 'email' => $email];
    }

    /** @return array{client: ApiClient, user: User, email: string} */
    protected function addMember(string $tenantId, string $profile, array $flags = []): array
    {
        $email = strtolower($profile).'-'.self::uid().'@teste.local';
        $user = User::admin()->create(['email' => $email, 'name' => 'Membro '.self::uid(), 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now(), 'lastTenantId' => $tenantId]);
        Membership::admin()->create(['tenantId' => $tenantId, 'userId' => $user->id, 'profile' => $profile, 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()] + $flags);
        TaskList::admin()->create(['tenantId' => $tenantId, 'ownerId' => $user->id, 'name' => 'Lista de tarefas', 'isDefault' => true]);

        return ['client' => $this->clientFor($user->id, $tenantId), 'user' => $user, 'email' => $email];
    }

    /** @param list<string>|null $areas @return array{client: ApiClient, user: User, email: string} */
    protected function createSuperAdmin(string $role = 'SUPER_ADMIN', ?array $areas = null): array
    {
        $email = 'sa-'.self::uid().'@teste.local';
        $data = ['email' => $email, 'name' => 'Super '.self::uid(), 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now(), 'platformRole' => $role];
        if ($areas !== null) {
            $data['platformAreas'] = $areas;
        }
        $user = User::admin()->create($data);

        return ['client' => $this->clientFor($user->id, null), 'user' => $user, 'email' => $email];
    }
}
