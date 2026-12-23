<?php

namespace Tests\Unit;

use App\Core\Modules;
use FilesystemIterator;
use PHPUnit\Framework\TestCase;
use RecursiveCallbackFilterIterator;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;
use SplFileInfo;

/**
 * Trava a documentação do repositório contra o que já aconteceu: README vazio, comentário apontando para documento que
 * não existe, variável de ambiente sem explicação no `.env.example` e variável prometida ali que nunca chega ao
 * contêiner. Precisa do repositório inteiro (contêiner de verificações e CI); só com `backend/`, é pulado.
 */
class DocumentacaoTest extends TestCase
{
    /** Pastas que não são código do projeto. */
    private const SKIP_DIRS = ['.git', 'node_modules', 'vendor', 'dist', 'storage', 'test-results', 'playwright-report', 'gerado'];

    /** Caminhos fictícios (repositório de mentira dos testes do Git) e o histórico, gravado pela publicação. */
    private const FICTITIOUS = ['backend/tests/Feature/Repository/GitRepoFixture.php', 'backend/tests/Feature/Repository/GitTasksTest.php', 'CHANGELOG.md'];

    /**
     * Variáveis lidas por `backend/config` ou pelo Compose que não entram no `.env.example`, com o motivo.
     * Ajuste novo para quem instala vai para o `.env.example`, não para cá.
     */
    private const ENV_WITHOUT_ENTRY = [
        'fixas no docker-compose.yml' => [
            'APP_NAME', 'LOG_CHANNEL', 'LOG_STACK', 'DB_HOST', 'DB_PORT', 'DB_DATABASE', 'DB_SSLMODE', 'APP_DB_USER',
            'ADMIN_DB_USER', 'OWNER_DB_USER', 'OWNER_DB_PASSWORD', 'DATABASE_CONTROL_DIR', 'HOST_BRIDGE_DIR', 'REDIS_HOST',
            'REDIS_PORT', 'REDIS_PREFIX', 'QUEUE_CONNECTION', 'CACHE_STORE', 'S3_ENDPOINT', 'ENGINE_URL', 'REVIEW_WORKSPACE',
        ],
        'gravada pela troca de versão (scripts/deploy-agent.sh)' => ['GIT_SHA'],
        'valor público ou interno com padrão no config, que o Compose não repassa' => [
            'APPLE_SIGNIN_CLIENT_ID', 'APPLE_SIGNIN_TEAM_ID', 'GOOGLE_IOS_CLIENT_ID', 'CLAUDE_CODE_BIN', 'EMBEDDINGS_TIMEOUT',
            'REDIS_DB', 'REDIS_CACHE_DB',
        ],
        'nome antigo de GIT_PANEL_ENABLED, ainda aceito' => ['REVIEWS_ENABLED'],
    ];

    /** Arquivos de configuração do próprio Laravel, com opções que o Orvya não usa (outros drivers de log, e-mail, cache…). */
    private const FRAMEWORK_CONFIG = ['app', 'cache', 'filesystems', 'horizon', 'logging', 'mail', 'queue'];

    private static function root(): string
    {
        return dirname(__DIR__, 3);
    }

    protected function setUp(): void
    {
        parent::setUp();
        if (! is_file(self::root().'/docker-compose.yml')) {
            $this->markTestSkipped('Sem a raiz do repositório nesta cópia.');
        }
    }

    private static function read(string $path): string
    {
        return (string) file_get_contents(self::root().'/'.$path);
    }

    /** @return list<string> arquivos de texto do projeto, relativos à raiz */
    private static function files(string $pattern): array
    {
        $root = self::root();
        $tree = new RecursiveCallbackFilterIterator(
            new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS),
            static fn (SplFileInfo $f): bool => ! $f->isLink() && ! ($f->isDir() && in_array($f->getFilename(), self::SKIP_DIRS, true)),
        );
        $out = [];
        foreach (new RecursiveIteratorIterator($tree) as $file) {
            $path = substr($file->getPathname(), strlen($root) + 1);
            if ($file->isFile() && preg_match($pattern, $path) === 1) {
                $out[] = $path;
            }
        }
        sort($out);

        return $out;
    }

    /** @return list<string> variáveis com entrada no `.env.example`, preenchidas ou comentadas */
    private static function documented(): array
    {
        preg_match_all('/^#?\s?([A-Z][A-Z0-9_]+)=/m', self::read('.env.example'), $m);

        return array_values(array_unique($m[1]));
    }

    /** @return list<string> */
    private static function readByConfig(): array
    {
        $out = [];
        foreach (glob(self::root().'/backend/config/*.php') ?: [] as $file) {
            if (! in_array(basename($file, '.php'), self::FRAMEWORK_CONFIG, true)) {
                preg_match_all('/\b(?:env|\$flag)\(\s*\'([A-Z0-9_]+)\'/', (string) file_get_contents($file), $m);
                preg_match_all('/\$flag\(\'([A-Z0-9_]+)\'/', (string) file_get_contents($file), $flags);
                array_push($out, ...$m[1], ...$flags[1]);
            }
        }

        return array_values(array_unique($out));
    }

    /** @return list<string> variáveis do `.env` que os arquivos do Compose interpolam */
    private static function readByCompose(): array
    {
        $out = [];
        foreach (glob(self::root().'/docker-compose*.yml') ?: [] as $file) {
            preg_match_all('/(?<!\$)\$\{([A-Z0-9_]+)/', (string) file_get_contents($file), $m);
            array_push($out, ...$m[1]);
        }

        return array_values(array_unique($out));
    }

    public function test_readme_tem_as_secoes_que_o_codigo_cita(): void
    {
        $readme = self::read('README.md');
        foreach (['## Início', '## Comandos', '## Testes', '## Outro servidor', '**IP do cliente.**'] as $section) {
            $this->assertStringContainsString($section, $readme, "README.md sem \"$section\"");
        }
        foreach (['CLAUDE.md', 'SECURITY.md', 'docs/README.md'] as $path) {
            $this->assertFileExists(self::root().'/'.$path);
        }
    }

    public function test_documentos_nao_mandam_apagar_os_volumes(): void
    {
        // `down -v` apaga os volumes do projeto inteiro, mesmo com `--profile`: banco e arquivos de quem segue o roteiro.
        $destructive = [];
        foreach (self::files('/\.md$/') as $path) {
            foreach (explode("\n", self::read($path)) as $n => $line) {
                if (preg_match('/\bcompose\b.*\bdown\b.*\s(?:-\w*v\w*|--volumes)\b/', $line) === 1) {
                    $destructive[] = "$path:".($n + 1);
                }
            }
        }
        $this->assertSame([], $destructive);

        preg_match_all('/^  (checks-[\w-]+):$/m', self::read('docker-compose.yml'), $services);
        $this->assertSame(1, preg_match('/^docker compose --profile checks rm -sfv (.+)$/m', self::read('README.md'), $m), 'README sem o encerramento das verificações');
        $this->assertEqualsCanonicalizing($services[1], explode(' ', $m[1]), 'serviços de teste que o README encerra');
    }

    public function test_volta_de_versao_troca_o_mesmo_que_o_agente(): void
    {
        $this->assertSame(1, preg_match('/^rollback\(\) \{\n(.*?)^\}/ms', self::read('scripts/deploy-agent.sh'), $agent));
        preg_match_all('/\bset_env (\w+)/', $agent[1], $restored);
        $this->assertSame(1, preg_match('/^## Voltar à versão anterior\n(.*?)^## /ms', self::read('docs/publicacao.md'), $section));
        preg_match_all('/s\/\^(\w+)=/', $section[1], $documented);
        $this->assertEqualsCanonicalizing($restored[1], $documented[1], 'variáveis do .env que voltam');
        $this->assertStringContainsString('docker-compose.production-hmr.yml', $section[1], 'com HMR, a interface não volta com as imagens');
    }

    public function test_servico_dito_desligado_no_readme_nao_sobe_sozinho(): void
    {
        preg_match_all('/^  ([\w-]+):\n((?:(?:    .*)?\n)+)/m', explode("\nservices:\n", self::read('docker-compose.yml'))[1], $m);
        $services = array_combine($m[1], $m[2]);
        $this->assertArrayHasKey('onlyoffice', $services, 'os serviços não foram lidos');
        preg_match_all('/^\| `([\w-]+)` \| (.*\bdesligad[oa]\b.*) \|$/m', self::read('README.md'), $rows);
        $wrong = array_filter($rows[1], static fn (string $name): bool => isset($services[$name]) && ! str_contains($services[$name], '    profiles:'));
        $this->assertSame([], array_values($wrong), 'sem `profiles` no Compose, o contêiner sobe sempre');
    }

    public function test_readme_diz_como_ver_o_cliente_atras_de_uma_cdn_com_o_modelo_de_proxy(): void
    {
        // O modelo grava no cabeçalho só quem conectou: sem o módulo real_ip, o PHP nunca vê o cliente da CDN.
        $this->assertMatchesRegularExpression('/^\s*proxy_set_header X-Forwarded-For \$remote_addr;/m', self::read('infra/nginx/host-proxy.conf'));
        $this->assertSame(1, preg_match('/^- \*\*Atrás de uma CDN.*$/m', self::read('README.md'), $m));
        $this->assertStringContainsString('set_real_ip_from', $m[0]);
        $this->assertStringContainsString('real_ip_header', $m[0]);
    }

    public function test_readme_avisa_que_trocar_o_perfil_dos_dados_exige_volume_novo(): void
    {
        $this->assertSame(1, preg_match('/^name: (\S+)$/m', self::read('docker-compose.yml'), $m));
        $command = "docker volume rm {$m[1]}_pgdata";
        $this->assertStringContainsString($command, self::read('backend/database/seeders/DevelopmentSeeder.php'), 'mensagem do seeder');
        $this->assertSame(1, preg_match('/^## Contas fictícias\n(.*?)^## /ms', self::read('README.md'), $section));
        $this->assertStringContainsString($command, $section[1]);
    }

    public function test_readme_diz_como_criar_o_primeiro_acesso_em_outro_servidor(): void
    {
        $this->assertSame(1, preg_match('/^## Outro servidor\n(.*?)^## /ms', self::read('README.md'), $section));
        $this->assertStringContainsString('`/install`', $section[1]);
        $this->assertStringContainsString('orvya:install-token --rotate', $section[1]);
    }

    public function test_documento_citado_no_codigo_existe(): void
    {
        $missing = [];
        foreach (self::files('/(\.(php|tsx?|mjs|cjs|js|css|md|ya?ml|sh|ps1|conf|prisma|sql|py|json)|\.env\.example|Dockerfile)$/') as $path) {
            if (in_array($path, self::FICTITIOUS, true) || str_ends_with($path, 'tests/Unit/DocumentacaoTest.php')) {
                continue;
            }
            preg_match_all('~(?<![\w./-])docs/[A-Za-z0-9_./-]*[A-Za-z0-9]~', self::read($path), $m);
            foreach (array_unique($m[0]) as $cited) {
                if (! file_exists(self::root().'/'.$cited)) {
                    $missing[] = "$path cita $cited";
                }
            }
        }
        $this->assertSame([], $missing);
    }

    public function test_ferramenta_citada_na_base_juridica_existe_no_assistente(): void
    {
        preg_match_all('/`((?:propor|buscar|gerar|ver|listar|calcular)_\w+)`/', self::read('docs/captain-base-juridica.md'), $m);
        $this->assertNotSame([], $m[1], 'as ferramentas não foram lidas');
        $code = self::read('backend/app/Modules/Captain/Office/OfficeCopilot.php').self::read('backend/app/Modules/Captain/LegalBase/LegalBaseService.php');
        $this->assertSame([], array_values(array_filter(array_unique($m[1]), static fn (string $tool): bool => ! str_contains($code, "'$tool'"))));
    }

    public function test_nome_de_codigo_nao_vira_o_nome_da_tela(): void
    {
        // "Assistente" é o nome na tela; classes, tabelas e pastas se chamam Captain.
        $wrong = [];
        foreach (self::files('/\.md$/') as $path) {
            preg_match_all('/`Assistente(?:::|\*)[^`]*`|"Assistente" → "Assistente"/', self::read($path), $m);
            array_push($wrong, ...array_map(static fn (string $name): string => "$path: $name", $m[0]));
        }
        $this->assertSame([], $wrong);
    }

    public function test_troca_de_nome_nao_repete_o_assistente(): void
    {
        // A troca de "Captain" por "Assistente" em massa dobrou o nome onde o texto já dizia "assistente do Captain".
        $wrong = [];
        foreach (self::files('/\.(php|tsx?|css|md)$/') as $path) {
            foreach (preg_grep('/\b(assistente) do \1\b/iu', explode("\n", self::read($path))) ?: [] as $n => $line) {
                $wrong[] = "$path:".($n + 1);
            }
        }
        $this->assertSame([], $wrong);
    }

    public function test_links_dos_documentos_abrem(): void
    {
        $broken = [];
        foreach (self::files('/\.md$/') as $path) {
            preg_match_all('/\]\(([^)\s]+)\)/', self::read($path), $m);
            foreach (array_unique($m[1]) as $link) {
                $target = explode('#', $link)[0];
                if ($target === '' || preg_match('/^[a-z]+:/', $target) === 1) {
                    continue;
                }
                if (! file_exists(self::root().'/'.dirname($path).'/'.$target)) {
                    $broken[] = "$path aponta para $link";
                }
            }
        }
        $this->assertSame([], $broken);
    }

    public function test_todo_modulo_do_backend_esta_na_documentacao(): void
    {
        preg_match_all('/^\| `(\w+)` \|/m', self::read('docs/modulos/README.md'), $m);
        $this->assertEqualsCanonicalizing(Modules::ALL, $m[1]);
    }

    public function test_env_example_explica_toda_variavel_lida(): void
    {
        $excused = array_merge(...array_values(self::ENV_WITHOUT_ENTRY));
        $read = array_unique([...self::readByConfig(), ...self::readByCompose()]);
        $this->assertGreaterThan(80, count($read), 'as variáveis não foram lidas');
        $this->assertSame([], array_values(array_diff($read, self::documented(), $excused)), 'sem entrada no .env.example');
        $this->assertSame([], array_values(array_intersect($excused, self::documented())), 'com entrada no .env.example: tire de ENV_WITHOUT_ENTRY');
    }

    public function test_variavel_do_env_example_chega_a_quem_a_le(): void
    {
        // COMPOSE_*: lidas pelo próprio Docker Compose.
        $ignored = array_diff(self::documented(), self::readByCompose(), ['COMPOSE_FILE', 'COMPOSE_PROFILES']);
        $this->assertSame([], array_values($ignored), 'o Compose não repassa: preencher no .env não tem efeito');
    }

    public function test_padroes_citados_no_env_example_sao_os_do_codigo(): void
    {
        $example = self::read('.env.example');
        $config = self::read('backend/config/orvya.php');
        foreach (['APNS_TEAM_ID', 'APNS_TOPIC'] as $key) {
            $this->assertSame(1, preg_match("/env\\('$key'\\) \\?: '([^']+)'/", $config, $m));
            $this->assertStringContainsString("$key={$m[1]}", $example, "padrão de $key");
        }
    }

    public function test_readme_do_engine_lista_as_rotas_e_os_jobs(): void
    {
        $readme = self::read('services/engine/README.md');
        $court = self::read('services/engine/src/routes/court.ts');
        $names = [];
        foreach (['calculations', 'documents', 'pdf', 'reports'] as $file) {
            preg_match_all("/^  '(\\/v1\\/[^']+)':/m", self::read("services/engine/src/routes/$file.ts"), $m);
            array_push($names, ...$m[1]);
        }
        $this->assertSame(1, preg_match('/const adminMethods.*?= \\{\\n(.*?)\\n\\};/s', $court, $admin));
        preg_match_all('/^  (\\w+): \\(/m', $admin[1], $m);
        array_push($names, ...array_map(static fn (string $method): string => "`$method`", $m[1]));
        preg_match_all("/=== '([\\w-]+)'\\)/", $court, $m);
        array_push($names, ...array_map(static fn (string $method): string => "`$method`", $m[1]));
        $this->assertGreaterThan(30, count($names), 'as rotas não foram lidas');
        $this->assertSame([], array_values(array_filter($names, static fn (string $name): bool => ! str_contains($readme, $name))), 'fora do README');

        preg_match_all('/^\\| `(searchApi[\\w.]+)` \\| `([^`]+)`/m', $readme, $m);
        $documented = array_combine($m[1], $m[2]);
        preg_match_all("/jobs\\.cron\\('(searchApi[\\w.]+)', '([^']+)'/", self::read('services/engine/src/modules/search-api/search-api.service.ts').self::read('services/engine/src/modules/search-api/publication-capture.service.ts'), $m);
        $registered = array_combine($m[1], $m[2]);
        ksort($documented);
        ksort($registered);
        $this->assertSame($registered, $documented, 'jobs e horários');
    }

    public function test_documento_publico_nao_traz_dado_do_servidor(): void
    {
        $found = [];
        foreach (self::files('/\.md$/') as $path) {
            foreach (explode("\n", self::read($path)) as $n => $line) {
                preg_match_all('/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/', $line, $ips);
                // 203.0.113.0/24 é a faixa reservada para documentação (RFC 5737).
                foreach (preg_grep('/^203\.0\.113\./', $ips[0], PREG_GREP_INVERT) as $ip) {
                    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false) {
                        $found[] = "$path:".($n + 1).' traz um IP público';
                    }
                }
                if (preg_match('~(?<![\w.])/(?:root|opt|etc/nginx)/~', $line) === 1) {
                    $found[] = "$path:".($n + 1).' traz uma pasta do servidor';
                }
            }
        }
        $this->assertSame([], $found);
    }
}
