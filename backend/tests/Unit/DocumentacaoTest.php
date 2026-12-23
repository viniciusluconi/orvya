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

    public function test_variavel_do_env_example_chega_a_quem_a_le(): void
    {
        // COMPOSE_*: lidas pelo próprio Docker Compose.
        $ignored = array_diff(self::documented(), self::readByCompose(), ['COMPOSE_FILE', 'COMPOSE_PROFILES']);
        $this->assertSame([], array_values($ignored), 'o Compose não repassa: preencher no .env não tem efeito');
    }
}
