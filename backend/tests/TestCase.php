<?php

namespace Tests;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Support\Crypto;
use App\Models\Membership;
use App\Models\Plan;
use App\Models\Session;
use App\Models\Subscription;
use App\Models\TaskList;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Efi\EfiClient;
use App\Modules\Efi\EfiPixClient;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Carbon;

/**
 * Base dos testes de API. Nunca truncar tabelas: cada cenário cria dados únicos, como na suíte original.
 * Prepare o banco uma vez com `php artisan orvya:test-db` (DB_DATABASE=orvya_test).
 */
abstract class TestCase extends BaseTestCase
{
    public const PASSWORD = 'Senha-Teste-Segura-2026';

    /**
     * Clientes HTTP com pausas entre as novas tentativas. Nos testes as pausas são zeradas (as tentativas continuam):
     * como o banco não é limpo, um teste que percorre todas as contas de cobrança (a conciliação noturna) passava
     * pelas contas de sandbox de outros cenários e dormia 15 s em cada uma. Quem precisa de outro valor define no
     * próprio setUp.
     */
    private const RETRYING_CLIENTS = [AsaasClient::class, EfiClient::class, EfiPixClient::class];

    /** @var array<class-string, list<int>> pausas de antes do teste, restauradas no fim */
    private array $retryDelays = [];

    protected function setUp(): void
    {
        parent::setUp();
        Ctx::enter(new RequestCtx('test'));
        foreach (self::RETRYING_CLIENTS as $client) {
            $this->retryDelays[$client] = $client::$retryDelaysMs;
            $client::$retryDelaysMs = array_fill(0, count($client::$retryDelaysMs), 0);
        }
    }

    protected function tearDown(): void
    {
        foreach ($this->retryDelays as $client => $delays) {
            $client::$retryDelaysMs = $delays;
        }
        parent::tearDown();
    }

    /** Sufixo ao acaso. Nas colunas únicas, peça 8 bytes: com 4, uma suíte com milhares de registros às vezes repete. */
    public static function uid(int $bytes = 4): string
    {
        return bin2hex(random_bytes($bytes));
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
        $email = 'owner-'.self::uid(8).'@teste.local';
        $user = User::admin()->create(['email' => $email, 'name' => 'Titular '.self::uid(), 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now()]);
        $slug = 'esc-'.self::uid(8);
        $tenant = Tenant::admin()->create(['name' => $opts['name'] ?? 'Escritório '.self::uid(), 'slug' => $slug, 'status' => 'ACTIVE', 'ownerUserId' => $user->id]);
        Membership::admin()->create(['tenantId' => $tenant->id, 'userId' => $user->id, 'profile' => 'COORDINATOR', 'isAdmin' => true, 'canAccessFinancial' => true, 'canAccessHonoraries' => true, 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        TaskList::admin()->create(['tenantId' => $tenant->id, 'ownerId' => $user->id, 'name' => 'Lista de tarefas', 'isDefault' => true]);

        return ['client' => $this->clientFor($user->id, $tenant->id), 'user' => $user, 'tenant' => $tenant, 'email' => $email];
    }

    /** Plano exclusivo do cenário, inclusive quando a fixture já tem uma assinatura do catálogo. */
    protected function setPlanFunctions(string $tenantId, array $features): Plan
    {
        $plan = Plan::admin()->create([
            'code' => 'TEST_'.strtoupper(self::uid()), 'name' => 'Funções em teste', 'isPublic' => false,
            'maxUsers' => 10, 'monitoredLawsuits' => 100, 'publicationNames' => 5, 'features' => $features,
        ]);
        $subscription = Subscription::admin()->where('tenantId', $tenantId)->first();
        if ($subscription) {
            $subscription->update(['planId' => $plan->id]);
        } else {
            Subscription::admin()->create(['tenantId' => $tenantId, 'planId' => $plan->id, 'cycle' => 'MONTHLY', 'status' => 'ACTIVE']);
        }

        return $plan;
    }

    /** @return array{client: ApiClient, user: User, email: string} */
    protected function addMember(string $tenantId, string $profile, array $flags = []): array
    {
        $email = strtolower($profile).'-'.self::uid(8).'@teste.local';
        $user = User::admin()->create(['email' => $email, 'name' => 'Membro '.self::uid(), 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now(), 'lastTenantId' => $tenantId]);
        Membership::admin()->create(['tenantId' => $tenantId, 'userId' => $user->id, 'profile' => $profile, 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()] + $flags);
        TaskList::admin()->create(['tenantId' => $tenantId, 'ownerId' => $user->id, 'name' => 'Lista de tarefas', 'isDefault' => true]);

        return ['client' => $this->clientFor($user->id, $tenantId), 'user' => $user, 'email' => $email];
    }

    /** @param list<string>|null $areas @return array{client: ApiClient, user: User, email: string} */
    protected function createSuperAdmin(string $role = 'SUPER_ADMIN', ?array $areas = null): array
    {
        $email = 'sa-'.self::uid(8).'@teste.local';
        $data = ['email' => $email, 'name' => 'Super '.self::uid(), 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now(), 'platformRole' => $role];
        if ($areas !== null) {
            $data['platformAreas'] = $areas;
        }
        $user = User::admin()->create($data);

        return ['client' => $this->clientFor($user->id, null), 'user' => $user, 'email' => $email];
    }
}
