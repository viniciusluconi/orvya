<?php

namespace Database\Seeders;

use App\Core\Context\Ctx;
use App\Models\Contact;
use App\Models\InstallationState;
use App\Models\Membership;
use App\Models\TaskList;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Auth\AuthService;
use App\Modules\Plans\CommercialOffer;
use App\Modules\Tenants\TenantsService;
use Database\Seeders\Demo\DemoActivities;
use Database\Seeders\Demo\DemoBilling;
use Database\Seeders\Demo\DemoConsultations;
use Database\Seeders\Demo\DemoContacts;
use Database\Seeders\Demo\DemoContext;
use Database\Seeders\Demo\DemoDocuments;
use Database\Seeders\Demo\DemoFinancial;
use Database\Seeders\Demo\DemoMatters;
use Database\Seeders\Demo\DemoPublications;
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/**
 * seed/demo.ts: 2 escritórios fictícios, um usuário por perfil + Super Admin, e dados de todos os módulos.
 * Idempotente por escritório: se o escritório já tiver contatos, ele é ignorado.
 * As gravações do escritório usam a conexão com RLS (`pgsql`), como `prisma.forTenant` no original.
 */
class DemoSeeder extends Seeder
{
    private const OFFICES = [
        ['name' => 'Silva & Associados', 'slug' => 'silva', 'document' => '11222333000181'],
        ['name' => 'Oliveira Advocacia', 'slug' => 'oliveira', 'document' => '45723174000110'],
    ];

    private const USERS = [
        ['key' => 'coordenador', 'name' => 'Carla Mendes', 'profile' => 'COORDINATOR', 'isAdmin' => true, 'fin' => true],
        ['key' => 'autonomo', 'name' => 'Rafael Costa', 'profile' => 'AUTONOMOUS_LAWYER', 'isAdmin' => false, 'fin' => true],
        ['key' => 'supervisionado', 'name' => 'Juliana Prado', 'profile' => 'SUPERVISED_LAWYER', 'isAdmin' => false, 'fin' => false],
        ['key' => 'colaborador', 'name' => 'Pedro Alves', 'profile' => 'COLLABORATOR', 'isAdmin' => false, 'fin' => false],
    ];

    private const STEPS = [
        'contatos' => [DemoContacts::class, 'seed'],
        'processos' => [DemoMatters::class, 'seed'],
        'atendimentos' => [DemoConsultations::class, 'seed'],
        'atividades' => [DemoActivities::class, 'seed'],
        'documentos' => [DemoDocuments::class, 'seed'],
        'faturamento' => [DemoBilling::class, 'seed'],
        'financeiro' => [DemoFinancial::class, 'seed'],
        'publicações' => [DemoPublications::class, 'seed'],
    ];

    public bool $rich = false;

    /** Senha aleatória da rodada, quando DEMO_PASSWORD não foi definida (mostrada uma vez no log do setup). */
    private static ?string $generated = null;

    public static function password(): string
    {
        $configured = config('orvya.demo_password');
        if (is_string($configured) && $configured !== '') {
            return $configured;
        }

        return self::$generated ??= Str::password(20, symbols: false);
    }

    /** Sem DEMO_PASSWORD, a senha é aleatória e só existe neste log. */
    public static function passwordIsGenerated(): bool
    {
        $configured = config('orvya.demo_password');

        return ! is_string($configured) || $configured === '';
    }

    /**
     * O Super Admin fictício só nasce no computador de quem desenvolve (APP_URL em localhost). Num servidor público,
     * mesmo com DEMO_SEED ligado, a instalação continua pendente em /install, com o token no log do setup.
     */
    public static function localOnly(): bool
    {
        $host = strtolower((string) parse_url((string) config('orvya.app_url'), PHP_URL_HOST));
        $host = trim($host, '[]');

        return in_array($host, ['localhost', '127.0.0.1', '::1'], true) || str_ends_with($host, '.localhost');
    }

    private function log(string $line): void
    {
        $this->command?->getOutput()->writeln($line);
    }

    private static function ensureUser(string $email, string $name, string $passwordHash): User
    {
        $existing = User::admin()->where('email', $email)->first();
        if ($existing) {
            return $existing;
        }
        $u = User::admin()->create(['email' => $email, 'name' => $name, 'passwordHash' => $passwordHash, 'passwordChangedAt' => Carbon::now()]);
        UserPreference::admin()->create(AuthService::defaultPreferences($u->id));

        return $u;
    }

    private static function addMember(string $tenantId, string $userId, array $data): void
    {
        Membership::admin()->create(['tenantId' => $tenantId, 'userId' => $userId, 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()] + $data);
        TaskList::admin()->create(['tenantId' => $tenantId, 'ownerId' => $userId, 'name' => 'Lista de tarefas', 'isDefault' => true]);
    }

    private static function isMember(string $tenantId, string $userId): bool
    {
        return Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->exists();
    }

    public function run(): void
    {
        $this->call(GlobalSeeder::class);
        DemoMatters::seedEconomicIndexes();
        $passwordHash = AuthService::hashPassword(self::password());
        $tenants = app(TenantsService::class);

        $superAdmin = User::admin()->where('platformRole', 'SUPER_ADMIN')->orderBy('createdAt')->first();
        if (! $superAdmin && self::localOnly()) {
            $superAdmin = User::admin()->create(['email' => 'superadmin@orvya.demo', 'name' => 'Super Admin Demo', 'passwordHash' => $passwordHash, 'passwordChangedAt' => Carbon::now(), 'platformRole' => 'SUPER_ADMIN', 'platformRoleGrantedAt' => Carbon::now()]);
            UserPreference::admin()->create(AuthService::defaultPreferences($superAdmin->id));
        }
        if ($superAdmin) {
            InstallationState::admin()->where('id', 1)->whereNull('completedAt')->update(['completedAt' => Carbon::now(), 'firstSuperAdminId' => $superAdmin->id, 'installTokenHash' => null]);
        } else {
            $this->log('Super Admin fictício não criado: APP_URL não é localhost. Crie o primeiro Super Admin em /install.');
        }

        foreach (self::OFFICES as $index => $office) {
            $users = [];
            $coordinator = self::ensureUser("coordenador@{$office['slug']}.demo", $index === 0 ? 'Carla Mendes' : 'Marcos Oliveira', $passwordHash);
            $tenant = Tenant::admin()->where('name', $office['name'])->whereNull('deletedAt')->first();
            if (! $tenant) {
                // O primeiro escritório (o do Super Admin) usa o plano Interno; o segundo testa o plano da avaliação do cadastro.
                $tenant = $tenants->createStandalone([
                    'name' => $office['name'], 'document' => $office['document'], 'planCode' => $index === 0 ? 'INTERNO' : CommercialOffer::DEFAULT_TRIAL_PLAN_CODE,
                    'complimentary' => $index === 0, 'trial' => $index === 1, 'owner' => ['userId' => $coordinator->id],
                ]);
            } elseif (! self::isMember($tenant->id, $coordinator->id)) {
                self::addMember($tenant->id, $coordinator->id, ['profile' => 'COORDINATOR', 'isAdmin' => true, 'canAccessFinancial' => true, 'canAccessHonoraries' => true]);
            }
            $users[] = ['id' => $coordinator->id, 'name' => $coordinator->name, 'profile' => 'COORDINATOR'];

            foreach (array_slice(self::USERS, 1) as $n => $u) {
                $name = $index === 0 ? $u['name'] : explode(' ', $u['name'])[0].' '.['Ramos', 'Teixeira', 'Barros'][$n];
                $user = self::ensureUser("{$u['key']}@{$office['slug']}.demo", $name, $passwordHash);
                if (! self::isMember($tenant->id, $user->id)) {
                    self::addMember($tenant->id, $user->id, ['profile' => $u['profile'], 'isAdmin' => $u['isAdmin'], 'canAccessFinancial' => $u['fin'], 'canAccessHonoraries' => $u['fin']]);
                }
                $users[] = ['id' => $user->id, 'name' => $user->name, 'profile' => $u['profile']];
            }
            // O Super Admin principal também coordena o primeiro escritório (como na instalação).
            if ($index === 0 && $superAdmin && ! self::isMember($tenant->id, $superAdmin->id)) {
                self::addMember($tenant->id, $superAdmin->id, ['profile' => 'COORDINATOR', 'isAdmin' => true, 'canAccessFinancial' => true, 'canAccessHonoraries' => true]);
            }

            if (Contact::admin()->where('tenantId', $tenant->id)->exists()) {
                $this->log("Escritório \"{$office['name']}\" já possui dados — ignorado.");

                continue;
            }
            $ctx = new DemoContext($tenant->id, $tenant->name, $coordinator->id, $users, $index, $this->rich ? 4 : 1, 20261026 + $index);
            Ctx::runAsTenant($tenant->id, function () use ($ctx, $office) {
                foreach (self::STEPS as $label => $fn) {
                    $fn($ctx);
                    $this->log("  {$office['name']}: $label ok");
                }
            }, ['userId' => $coordinator->id]);
            $this->log("Escritório \"{$office['name']}\" populado.");
        }
        // Contas de demonstração já passaram pelas boas-vindas; o modal da OAB fica para contas reais.
        User::admin()->update(['welcomeOabPending' => false]);
        $this->log(self::passwordIsGenerated()
            ? 'Seed demo concluído. Senha aleatória das contas fictícias (anote; não aparece de novo): '.self::password()
            : 'Seed demo concluído. Senha definida por DEMO_PASSWORD.');
    }
}
