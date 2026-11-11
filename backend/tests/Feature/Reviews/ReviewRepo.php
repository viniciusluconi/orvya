<?php

namespace Tests\Feature\Reviews;

use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;

/** Repositório git temporário com a estrutura do Orvya (raiz com backend/, frontend/, services/, docs/). */
trait ReviewRepo
{
    /** @var list<string> */
    private array $tempDirs = [];

    protected function makeRepo(array $files = []): string
    {
        $root = sys_get_temp_dir().'/orvya-review-repo-'.bin2hex(random_bytes(5));
        $this->tempDirs[] = $root;
        $defaults = [
            '.gitignore' => ".env\n.env.*\n!.env.example\nbackend/vendor/\nbackend/storage/\nnode_modules/\n",
            '.env' => "ENCRYPTION_KEY=segredo-real\n",
            '.env.example' => "ENCRYPTION_KEY=\n",
            'backend/.env' => "DB_PASSWORD=segredo\n",
            'backend/app/Modules/Matters/MattersService.php' => "<?php\n\nclass MattersService\n{\n    public function total(): int\n    {\n        return 1;\n    }\n}\n",
            'backend/app/Modules/Reviews/ReviewsModule.php' => "<?php\n// mecanismo de revisão\n",
            'backend/composer.json' => "{}\n",
            'backend/composer.lock' => "{}\n",
            'backend/phpunit.xml' => "<phpunit/>\n",
            'backend/database/migrations/2026_01_01_000000_existente.php' => "<?php\n// migration aplicada\n",
            'backend/storage/logs/laravel.log' => "log\n",
            'backend/vendor/autoload.php' => "<?php\n",
            'frontend/package.json' => "{}\n",
            'frontend/apps/web/src/App.tsx' => "export const App = () => null;\n",
            'frontend/apps/web/tsconfig.json' => "{}\n",
            'frontend/node_modules/pkg/index.js' => "module.exports = 1;\n",
            'services/engine/src/main.ts' => "console.log('engine');\n",
            'services/engine/.env.local' => "TOKEN=x\n",
            'infra/docker/backend.Dockerfile' => "FROM php\n",
            'scripts/checks.sh' => "#!/bin/sh\n",
            '.github/workflows/ci.yml' => "name: ci\n",
            'docs/modulos/processos.md' => "# Processos\n",
            'docs/modulos/revisoes/README.md' => "# Revisões\n",
        ];
        foreach (array_merge($defaults, $files) as $path => $content) {
            File::ensureDirectoryExists(dirname("$root/$path"));
            File::put("$root/$path", $content);
        }
        $git = fn (array $args) => Process::path($root)->env(['GIT_CONFIG_NOSYSTEM' => '1', 'HOME' => $root])->run(['git', '-c', 'safe.directory=*', '-c', 'user.name=Teste', '-c', 'user.email=teste@orvya.local', ...$args])->throw();
        $git(['init', '-q', '-b', 'main']);
        $git(['add', '-A']);
        $git(['commit', '-q', '-m', 'inicial']);

        return $root;
    }

    protected function commitCount(string $root): int
    {
        return (int) trim(Process::path($root)->run(['git', '-c', 'safe.directory=*', 'rev-list', '--count', 'HEAD'])->output());
    }

    protected function tearDown(): void
    {
        foreach ($this->tempDirs as $dir) {
            File::deleteDirectory($dir);
        }
        parent::tearDown();
    }
}
