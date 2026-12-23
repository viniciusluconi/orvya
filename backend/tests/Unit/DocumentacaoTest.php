<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;

/**
 * Trava a documentação do repositório contra o que já aconteceu: README vazio, comentário apontando para documento que
 * não existe, variável de ambiente sem explicação no `.env.example` e variável prometida ali que nunca chega ao
 * contêiner. Precisa do repositório inteiro (contêiner de verificações e CI); só com `backend/`, é pulado.
 */
class DocumentacaoTest extends TestCase
{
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
}
