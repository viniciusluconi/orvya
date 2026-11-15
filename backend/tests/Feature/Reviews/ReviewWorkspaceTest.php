<?php

namespace Tests\Feature\Reviews;

use App\Modules\Reviews\Review\ReviewWorkspace;
use RuntimeException;
use Tests\TestCase;

/** Acesso da IA ao repositório: limites de caminho, áreas ocultas, somente leitura, links, originais e diff. */
class ReviewWorkspaceTest extends TestCase
{
    use ReviewRepo;

    private function workspace(string $root): ReviewWorkspace
    {
        $state = sys_get_temp_dir().'/orvya-review-state-'.bin2hex(random_bytes(4));
        $this->tempDirs[] = $state;

        return new ReviewWorkspace($root, $state);
    }

    private function refused(callable $fn, string $needle): void
    {
        try {
            $fn();
            $this->fail("Era esperada a recusa ({$needle}).");
        } catch (RuntimeException $e) {
            $this->assertStringContainsString($needle, $e->getMessage());
        }
    }

    public function test_bloqueia_saida_da_raiz_segredos_e_dependencias_em_qualquer_nivel(): void
    {
        $root = $this->makeRepo();
        $ws = $this->workspace($root);
        $outside = sys_get_temp_dir().'/orvya-fora-'.bin2hex(random_bytes(3));
        file_put_contents($outside, 'fora');
        $this->tempDirs[] = $outside;

        $this->refused(fn () => $ws->read('../fora.txt'), 'fora do repositório');
        $this->refused(fn () => $ws->read($outside), 'fora do repositório');
        $this->refused(fn () => $ws->read("backend/../../{$outside}"), 'fora do repositório');
        foreach (['.env', 'backend/.env', 'services/engine/.env.local', '.git/config', 'backend/storage/logs/laravel.log', 'backend/vendor/autoload.php', 'frontend/node_modules/pkg/index.js', 'backend/bootstrap/cache/services.php', 'deploy/id_rsa', 'infra/certs/servidor.pem', 'auth.json'] as $path) {
            $this->refused(fn () => $ws->read($path), 'protegido');
            $this->refused(fn () => $ws->write($path, 'x'), 'protegido');
        }
        // Modelo sem segredos continua legível, mas não muda.
        $this->assertStringContainsString('ENCRYPTION_KEY=', $ws->read('.env.example'));
        $this->refused(fn () => $ws->write('.env.example', 'X=1'), 'somente leitura');
        $this->refused(fn () => $ws->read("backend/app/\0Matters"), 'inválido');
    }

    public function test_links_simbolicos_nao_servem_de_atalho(): void
    {
        $root = $this->makeRepo();
        symlink('/etc', "$root/docs/etc");
        symlink("$root/backend/.env", "$root/docs/env-link.md");
        symlink("$root/backend/app", "$root/docs/app-link");
        $ws = $this->workspace($root);

        $this->refused(fn () => $ws->read('docs/etc/passwd'), 'fora do repositório');
        $this->refused(fn () => $ws->read('docs/env-link.md'), 'protegido');
        $this->refused(fn () => $ws->write('docs/etc/novo.txt', 'x'), 'fora do repositório');
        // Dentro da raiz e fora das áreas protegidas, ler pelo link é permitido; alterar pelo link, não.
        $this->assertStringContainsString('class MattersService', $ws->read('docs/app-link/Modules/Matters/MattersService.php'));
        $this->refused(fn () => $ws->write('docs/app-link/Modules/Matters/Novo.php', '<?php'), 'link simbólico');
        $this->refused(fn () => $ws->edit('docs/app-link/Modules/Matters/MattersService.php', 'return 1;', 'return 2;'), 'link simbólico');
        $this->assertStringContainsString('return 1;', (string) file_get_contents("$root/backend/app/Modules/Matters/MattersService.php"));
    }

    public function test_infraestrutura_dependencias_verificacoes_e_o_proprio_mecanismo_sao_somente_leitura(): void
    {
        $root = $this->makeRepo();
        $ws = $this->workspace($root);
        foreach (['infra/docker/backend.Dockerfile', 'scripts/checks.sh', '.github/workflows/ci.yml', 'backend/composer.json', 'backend/composer.lock', 'frontend/package.json', 'frontend/apps/web/tsconfig.json', 'backend/phpunit.xml', 'backend/app/Modules/Reviews/ReviewsModule.php', 'backend/app/Modules/Reviews/Novo.php', 'backend/tests/Feature/Reviews/NovoTest.php', 'backend/config/reviews.php', 'docs/modulos/revisoes/README.md', 'docker-compose.yml', '.gitignore'] as $path) {
            $this->refused(fn () => $ws->write($path, 'alterado'), 'somente leitura');
        }
        $this->assertStringContainsString('FROM php', $ws->read('infra/docker/backend.Dockerfile'));
        $this->assertSame("FROM php\n", file_get_contents("$root/infra/docker/backend.Dockerfile"));
        // As telas do Super Admin acompanham o design system e as verificações como as demais.
        foreach (['frontend/apps/web/src/modules/superadmin/pages/reviews/ReviewsPage.tsx', 'frontend/apps/web/src/modules/superadmin/pages/integrations/GitHubPanel.tsx', 'frontend/apps/web/src/modules/superadmin/pages/integrations/AnthropicPanel.tsx'] as $path) {
            $this->assertStringContainsString('Arquivo gravado', $ws->write($path, "export {};\n"));
        }
    }

    public function test_correcao_de_estilo_alcanca_arquivos_protegidos_so_no_backend_e_sem_sobrescrever_edicao_alheia(): void
    {
        $migration = 'backend/database/migrations/2026_01_01_000000_existente.php';
        $root = $this->makeRepo();
        $ws = $this->workspace($root);
        $sha = fn (string $rel) => sha1_file("$root/$rel");

        $this->assertSame('applied', $ws->formatted($migration, $sha($migration), "<?php\n\n// migration aplicada\n"));
        $this->assertSame('applied', $ws->formatted('backend/app/Modules/Reviews/ReviewsModule.php', $sha('backend/app/Modules/Reviews/ReviewsModule.php'), "<?php\n\n// mecanismo de revisão\n"));
        $this->assertSame('unchanged', $ws->formatted('backend/app/Modules/Matters/MattersService.php', $sha('backend/app/Modules/Matters/MattersService.php'), (string) file_get_contents("$root/backend/app/Modules/Matters/MattersService.php")));
        // O arquivo mudou depois do pedido de correção: fica como está.
        $this->assertSame('stale', $ws->formatted('backend/app/Modules/Matters/MattersService.php', sha1('conteúdo antigo'), "<?php\n"));
        $this->assertStringContainsString('return 1;', (string) file_get_contents("$root/backend/app/Modules/Matters/MattersService.php"));
        $this->refused(fn () => $ws->formatted('scripts/checks.sh', $sha('scripts/checks.sh'), 'exit 0'), 'só altera arquivos PHP do backend');
        $this->refused(fn () => $ws->formatted('frontend/apps/web/src/App.tsx', $sha('frontend/apps/web/src/App.tsx'), 'x'), 'só altera arquivos PHP do backend');
        $this->refused(fn () => $ws->formatted('backend/vendor/autoload.php', $sha('backend/vendor/autoload.php'), '<?php'), 'protegido');
        $this->assertSame([$migration, 'backend/app/Modules/Reviews/ReviewsModule.php'], $ws->changedFiles());
        // A IA continua sem editar esses arquivos diretamente.
        $this->refused(fn () => $ws->edit($migration, 'aplicada', 'mudada'), 'migration nova');
    }

    public function test_impressao_mostra_alteracoes_feitas_fora_da_revisao_e_arquivos_protegidos_citados(): void
    {
        $root = $this->makeRepo();
        $ws = $this->workspace($root);
        $ws->recordBaseline();
        $before = $ws->fingerprint();
        $this->assertArrayHasKey('backend/app/Modules/Matters/MattersService.php', $before);
        $this->assertArrayNotHasKey('.env', $before);
        $this->assertArrayNotHasKey('backend/vendor/autoload.php', $before);

        $ws->write('docs/modulos/revisoes/processos.md', "# Integridade\n");
        file_put_contents("$root/docs/de-outra-pessoa.md", "x\n");
        file_put_contents("$root/frontend/apps/web/src/App.tsx", "export const App = () => 1;\n");
        $after = $ws->fingerprint();
        $this->assertSame(['docs/de-outra-pessoa.md', 'docs/modulos/revisoes/processos.md', 'frontend/apps/web/src/App.tsx'], ReviewWorkspace::differences($before, $after));
        // As alterações da própria revisão não contam como alheias.
        $this->assertSame(['docs/de-outra-pessoa.md', 'frontend/apps/web/src/App.tsx'], $ws->foreignChanges());
        // A impressão do início fica a mesma numa retomada.
        $ws->recordBaseline();
        $this->assertSame(['docs/de-outra-pessoa.md', 'frontend/apps/web/src/App.tsx'], $ws->foreignChanges());

        $output = "FAIL  database/migrations/2026_01_01_000000_existente.php\n⨯ app/Modules/Reviews/ReviewsModule.php:3\nsrc/App.tsx(1,1): error TS2322\n./app/Modules/Matters/MattersService.php";
        $this->assertSame(['backend/database/migrations/2026_01_01_000000_existente.php', 'backend/app/Modules/Reviews/ReviewsModule.php'], $ws->protectedMentioned($output));
        $this->assertSame([], $ws->protectedMentioned('nenhum caminho aqui, só index.ts'));
    }

    public function test_migrations_existentes_nao_mudam_mas_uma_nova_pode_ser_criada_e_ajustada(): void
    {
        $root = $this->makeRepo();
        $ws = $this->workspace($root);
        $this->refused(fn () => $ws->edit('backend/database/migrations/2026_01_01_000000_existente.php', 'aplicada', 'mudada'), 'migration nova');
        $this->refused(fn () => $ws->delete('backend/database/migrations/2026_01_01_000000_existente.php'), 'migration nova');
        $ws->write('backend/database/migrations/2026_12_01_000000_correcao.php', "<?php\n// v1\n");
        $ws->edit('backend/database/migrations/2026_12_01_000000_correcao.php', 'v1', 'v2');
        $this->assertStringContainsString('v2', (string) file_get_contents("$root/backend/database/migrations/2026_12_01_000000_correcao.php"));
    }

    public function test_guarda_originais_lista_e_compara_as_alteracoes_da_revisao(): void
    {
        $root = $this->makeRepo();
        $ws = $this->workspace($root);
        $listed = $ws->listFiles();
        $this->assertDoesNotMatchRegularExpression('#(^|/)\.env(\.local)?$#m', $listed);
        $this->assertStringContainsString('.env.example', $listed);
        $this->assertStringNotContainsString('node_modules', $listed);
        $this->assertStringNotContainsString('backend/storage', $listed);
        $this->assertStringContainsString("1\t<?php", $ws->read('backend/app/Modules/Matters/MattersService.php'));
        $this->assertStringContainsString('MattersService.php', $ws->search('return [0-9]', 'backend', '*.php'));
        $this->assertSame('Nenhuma ocorrência.', $ws->search('segredo'));

        $ws->edit('backend/app/Modules/Matters/MattersService.php', 'return 1;', 'return 2;');
        $ws->write('docs/modulos/revisoes/processos.md', "# Integridade\n");
        $this->assertSame(['backend/app/Modules/Matters/MattersService.php', 'docs/modulos/revisoes/processos.md'], $ws->changedFiles());
        $this->assertStringContainsString('+        return 2;', $ws->diff('backend/app/Modules/Matters/MattersService.php'));
        $summary = collect($ws->changeSummary())->keyBy('path');
        $this->assertSame('modified', $summary['backend/app/Modules/Matters/MattersService.php']['status']);
        $this->assertSame('added', $summary['docs/modulos/revisoes/processos.md']['status']);

        // Outro processo (servidor MCP) enxerga o mesmo estado; desfazer a alteração tira o arquivo da lista.
        $other = new ReviewWorkspace($root, (fn () => $this->stateDir)->call($ws));
        $other->edit('backend/app/Modules/Matters/MattersService.php', 'return 2;', 'return 1;');
        $ws->reload();
        $this->assertSame(['docs/modulos/revisoes/processos.md'], $ws->changedFiles());
    }

    public function test_edicao_exige_trecho_unico_e_recusa_binarios(): void
    {
        $root = $this->makeRepo(['docs/dup.md' => "a\na\n", 'docs/logo.png' => "\x89PNG\0\0binario"]);
        $ws = $this->workspace($root);
        $this->refused(fn () => $ws->edit('docs/dup.md', 'a', 'b'), 'aparece 2 vezes');
        $this->assertStringContainsString('2 ocorrência', $ws->edit('docs/dup.md', 'a', 'b', true));
        $this->refused(fn () => $ws->read('docs/logo.png'), 'binário');
        $this->refused(fn () => $ws->write('docs/logo.png', 'texto'), 'binário');
        $this->assertSame("\x89PNG\0\0binario", file_get_contents("$root/docs/logo.png"));
    }
}
