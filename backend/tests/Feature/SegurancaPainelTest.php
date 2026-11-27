<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use Database\Seeders\DemoSeeder;
use Illuminate\Routing\RouteCollection;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

/**
 * Proteções do painel antes da divulgação: a área Operação só abre com a lista de IPs preenchida, as revisões por IA e o
 * Git pelo painel não existem fora do desenvolvimento e o Super Admin fictício nunca nasce num servidor público.
 */
class SegurancaPainelTest extends TestCase
{
    /** Executa com a configuração de segurança dada, numa transação revertida (as configurações são globais). */
    private function comSeguranca(array $security, callable $fn): void
    {
        $settings = app(SettingsService::class);
        Database::connection('admin')->beginTransaction();
        try {
            $settings->set('security', $security);
            $fn();
        } finally {
            Database::connection('admin')->rollBack();
            $settings->invalidate('security');
        }
    }

    public function test_area_operacao_exige_a_lista_de_ips_quando_ligada(): void
    {
        config(['orvya.operations_require_ip_allowlist' => true]);
        $sa = $this->createSuperAdmin();
        $this->comSeguranca(['impersonationMaxMinutes' => 60, 'superadminIpAllowlist' => []], function () use ($sa) {
            $bloqueada = $sa['client']->get('/superadmin/integrations/anthropic');
            $this->assertSame(403, $bloqueada->status(), $bloqueada->getContent());
            $this->assertSame('OPERATIONS_IP_ALLOWLIST_REQUIRED', $bloqueada->json('error.code'));
            // Fora da Operação nada muda, e a própria lista continua editável para ser cadastrada.
            $this->assertSame(200, $sa['client']->get('/superadmin/settings')->status());
            $this->assertSame(200, $sa['client']->get('/superadmin/tenants')->status());
            $salva = $sa['client']->put('/superadmin/settings/security', ['value' => ['impersonationMaxMinutes' => 60, 'superadminIpAllowlist' => ['127.0.0.1']]]);
            $this->assertSame(200, $salva->status(), $salva->getContent());
            app(SettingsService::class)->invalidate('security');
            $this->assertSame(200, $sa['client']->get('/superadmin/integrations/anthropic')->status());
        });
    }

    public function test_area_operacao_sem_a_exigencia_segue_como_antes(): void
    {
        config(['orvya.operations_require_ip_allowlist' => false]);
        $sa = $this->createSuperAdmin();
        $this->comSeguranca(['impersonationMaxMinutes' => 60, 'superadminIpAllowlist' => []], function () use ($sa) {
            $this->assertSame(200, $sa['client']->get('/superadmin/integrations/anthropic')->status());
        });
    }

    /** @return list<string> */
    private static function rotasDasRevisoes(bool $ligadas): array
    {
        config(['orvya.reviews_enabled' => $ligadas]);
        $router = app('router');
        $antes = $router->getRoutes();
        $router->setRoutes(new RouteCollection);
        try {
            require app_path('Modules/Reviews/routes.php');

            return array_map(static fn ($r) => $r->methods()[0].' '.$r->uri(), array_values($router->getRoutes()->getRoutes()));
        } finally {
            $router->setRoutes($antes);
            Route::getRoutes()->refreshNameLookups();
        }
    }

    public function test_revisoes_e_git_nao_registram_rotas_fora_do_desenvolvimento(): void
    {
        $desligadas = self::rotasDasRevisoes(false);
        $this->assertContains('POST superadmin/integrations/openai/codex/login', $desligadas);
        $this->assertContains('DELETE superadmin/integrations/openai/codex/login', $desligadas);
        $this->assertContains('DELETE superadmin/integrations/openai/codex', $desligadas);
        $this->assertContains('GET superadmin/integrations/anthropic', $desligadas, 'a Anthropic serve ao assistente do Atendimento');
        foreach ($desligadas as $rota) {
            $this->assertStringNotContainsString('reviews', $rota);
            $this->assertStringNotContainsString('github', $rota);
        }
        $ligadas = self::rotasDasRevisoes(true);
        $this->assertContains('POST superadmin/reviews', $ligadas);
        $this->assertContains('POST superadmin/integrations/github/tasks', $ligadas);
    }

    public function test_auth_me_so_publica_as_revisoes_onde_elas_existem(): void
    {
        $sa = $this->createSuperAdmin();
        config(['orvya.reviews_enabled' => true]);
        $this->assertTrue($sa['client']->get('/auth/me')->json('features.reviews'));
        config(['orvya.reviews_enabled' => false]);
        $this->assertNull($sa['client']->get('/auth/me')->json('features.reviews'));
        $escritorio = $this->createTenantWithOwner();
        config(['orvya.reviews_enabled' => true]);
        $this->assertNull($escritorio['client']->get('/auth/me')->json('features.reviews'), 'quem não é da plataforma nunca recebe a chave');
    }

    public function test_seed_de_demonstracao_so_cria_super_admin_em_localhost_e_sem_senha_publica(): void
    {
        foreach (['http://localhost:8088' => true, 'http://127.0.0.1:8088' => true, 'http://[::1]:8088' => true, 'http://orvya.localhost' => true, 'https://demo.orvya.net' => false, 'https://app.orvya.net' => false, 'http://localhost.evil.test' => false] as $url => $local) {
            config(['orvya.app_url' => $url]);
            $this->assertSame($local, DemoSeeder::localOnly(), $url);
        }
        config(['orvya.demo_password' => null]);
        $this->assertTrue(DemoSeeder::passwordIsGenerated());
        $gerada = DemoSeeder::password();
        $this->assertSame(20, strlen($gerada));
        $this->assertNotSame('Orvya-Dev-2026!', $gerada);
        $this->assertSame($gerada, DemoSeeder::password(), 'a mesma senha vale para todas as contas da rodada');
        config(['orvya.demo_password' => 'Senha-Local-123']);
        $this->assertFalse(DemoSeeder::passwordIsGenerated());
        $this->assertSame('Senha-Local-123', DemoSeeder::password());
    }

    public function test_setup_so_roda_o_seed_de_demonstracao_com_a_flag(): void
    {
        $setup = (string) file_get_contents(app_path('Core/Console/SetupCommand.php'));
        $this->assertMatchesRegularExpression("/config\\('orvya\\.demo_seed'\\) && config\\('app\\.env'\\) !== 'production'/", $setup);
        $this->assertFalse((bool) config('orvya.demo_seed'), 'o padrão (sem DEMO_SEED) é desligado');
    }
}
