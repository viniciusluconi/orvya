<?php

namespace App\Modules\Reviews\Review;

use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use RuntimeException;

/**
 * Acesso da IA ao repositório durante a revisão: listar, ler, buscar e editar arquivos, sempre dentro da raiz do
 * repositório (backend/, frontend/, services/, tests/, docs/) e fora das áreas protegidas. Guarda o conteúdo original
 * de cada arquivo alterado (pasta de estado da revisão, fora do repositório) para listar e comparar as alterações.
 *
 * Proteções, avaliadas no caminho pedido e no caminho real (depois de resolver links simbólicos):
 * - ocultos (nunca lidos nem alterados): .git, .env*, dependências (vendor, node_modules), backend/storage,
 *   backend/bootstrap/cache, chaves e credenciais locais, em qualquer nível;
 * - somente leitura: infraestrutura, scripts, workflows, dependências travadas, configuração das verificações e o
 *   próprio mecanismo de revisão (executor, ferramentas e testes dele); migrations existentes não mudam (uma correção
 *   vira migration nova);
 * - escrita nunca passa por link simbólico, e nada sai da raiz.
 *
 * Única exceção às duas últimas regras: o resultado da correção automática de estilo ({@see formatted()}), que vem do
 * Pint e só muda a formatação de arquivos PHP do backend. Assim uma falha de estilo num arquivo protegido nunca impede a
 * revisão de concluir.
 */
class ReviewWorkspace
{
    /** Segmentos de caminho ocultos em qualquer nível. */
    public const HIDDEN_SEGMENTS = ['.git', 'node_modules', 'vendor', '.pnpm-store', '.claude'];

    /** Prefixos ocultos (a partir da raiz do repositório). */
    public const HIDDEN_PREFIXES = ['backend/storage/', 'backend/bootstrap/cache/', 'backend/public/storage', 'frontend/apps/web/dist/'];

    /** Nomes de arquivo ocultos em qualquer nível (segredos locais). */
    public const HIDDEN_NAMES = ['/^\.env(\..+)?$/', '/^auth\.json$/', '/^\.(npmrc|yarnrc(\.yml)?|netrc|pgpass)$/', '/^id_(rsa|ed25519|ecdsa)(\.pub)?$/', '/\.(pem|key|p12|pfx|jks|keystore|kdbx)$/i', '/^connections\.enc$/'];

    /** Exceções aos nomes ocultos (modelos sem segredos; continuam somente leitura). */
    public const VISIBLE_NAMES = ['.env.example'];

    /**
     * Prefixos somente leitura. As telas do Super Admin (Revisões por IA, Anthropic e GitHub) não estão aqui: são
     * interface comum, que não executa nem valida revisões, e precisam acompanhar o design system e as verificações.
     */
    public const READ_ONLY_PREFIXES = [
        'infra/', 'scripts/', '.github/', 'review/', 'docker-compose',
        'backend/app/Modules/Reviews/', 'backend/config/reviews.php', 'backend/tests/Feature/Reviews/', 'backend/bootstrap/', 'backend/artisan',
        'frontend/packages/tokens/lint-hex.mjs', 'docs/modulos/revisoes/README.md',
    ];

    /** Nomes de arquivo somente leitura em qualquer nível: dependências, imagens e configuração das verificações. */
    public const READ_ONLY_NAMES = [
        '/^(package|composer)\.json$/', '/^(package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|composer\.lock)$/',
        '/(^|\.)Dockerfile$/', '/\.Dockerfile$/', '/^\.(dockerignore|gitignore|gitattributes|gitmodules|editorconfig)$/', '/^\.env\.example$/',
        '/^tsconfig(\..+)?\.json$/', '/^(vite|vitest|eslint|playwright|prettier|postcss|tailwind)\.config\.[cm]?[jt]s$/', '/^\.(eslintrc|prettierrc)/',
        '/^(phpunit\.xml(\.dist)?|phpstan\.neon(\.dist)?|pint\.json)$/', '/^(CLAUDE|AGENTS)\.md$/',
    ];

    /** Arquivos que já existiam nestes diretórios não podem ser alterados nem removidos. */
    public const APPEND_ONLY_PREFIXES = ['backend/database/migrations/', 'services/engine/prisma/migrations/'];

    public const MAX_READ_LINES = 2000;

    public const MAX_READ_BYTES = 2_000_000;

    public const MAX_OUTPUT = 30_000;

    public const MAX_DIFF = 60_000;

    protected string $root;

    /** @var array<string, string|null> caminho => conteúdo original (null = arquivo criado na revisão) */
    protected array $originals = [];

    public function __construct(string $root, protected string $stateDir)
    {
        $real = realpath($root);
        if ($real === false || ! is_dir($real)) {
            throw new RuntimeException("Repositório da revisão não encontrado em {$root}.");
        }
        $this->root = rtrim($real, '/');
        $this->reload();
    }

    /** Relê o estado gravado (no modo Claude Code quem edita é o servidor MCP, outro processo). */
    public function reload(): void
    {
        $file = $this->stateDir.'/originals.json';
        $this->originals = is_file($file) ? (json_decode((string) file_get_contents($file), true) ?: []) : [];
    }

    public function root(): string
    {
        return $this->root;
    }

    // ------------------------------------------------------------------ regras de caminho

    /** Caminho relativo (já normalizado) em área oculta. */
    public static function isHidden(string $rel): bool
    {
        if ($rel === '') {
            return false;
        }
        $segments = explode('/', $rel);
        foreach ($segments as $segment) {
            if (in_array($segment, self::HIDDEN_SEGMENTS, true)) {
                return true;
            }
        }
        foreach (self::HIDDEN_PREFIXES as $prefix) {
            if ($rel === rtrim($prefix, '/') || str_starts_with($rel, $prefix)) {
                return true;
            }
        }
        $name = (string) end($segments);
        if (in_array($name, self::VISIBLE_NAMES, true)) {
            return false;
        }
        foreach (self::HIDDEN_NAMES as $re) {
            if (preg_match($re, $name)) {
                return true;
            }
        }

        return false;
    }

    public static function isReadOnly(string $rel): bool
    {
        foreach (self::READ_ONLY_PREFIXES as $prefix) {
            if ($rel === rtrim($prefix, '/') || str_starts_with($rel, $prefix)) {
                return true;
            }
        }
        $name = basename($rel);
        foreach (self::READ_ONLY_NAMES as $re) {
            if (preg_match($re, $name)) {
                return true;
            }
        }

        return false;
    }

    /** Área oculta: o conteúdo não sai do servidor (por exemplo no plano de commits). */
    public static function isProtectedPath(string $rel): bool
    {
        return self::isHidden(ltrim($rel, '/'));
    }

    /** Caminho relativo normalizado e validado (sem "..", dentro da raiz, fora das áreas ocultas). */
    public function normalize(string $path): string
    {
        if (preg_match('/[\x00-\x1F\x7F]/', $path)) {
            throw new RuntimeException('Caminho inválido.');
        }
        $path = trim(str_replace('\\', '/', $path));
        if (str_starts_with($path, '/')) {
            if ($path !== $this->root && ! str_starts_with($path, $this->root.'/')) {
                throw new RuntimeException("Caminho fora do repositório: {$path}");
            }
            $path = substr($path, strlen($this->root));
        }
        $parts = [];
        foreach (explode('/', $path) as $p) {
            if ($p === '' || $p === '.') {
                continue;
            }
            if ($p === '..') {
                throw new RuntimeException("Caminho fora do repositório: {$path}");
            }
            $parts[] = $p;
        }
        $rel = implode('/', $parts);
        if (self::isHidden($rel)) {
            throw new RuntimeException("Caminho protegido (não acessível na revisão): {$rel}");
        }
        $resolved = $this->resolved($rel);
        if ($resolved !== $rel && self::isHidden($resolved)) {
            throw new RuntimeException("Caminho protegido (não acessível na revisão): {$rel}");
        }

        return $rel;
    }

    /**
     * Caminho real relativo à raiz, resolvendo links do ancestral existente mais profundo. Falha se sair da raiz.
     */
    protected function resolved(string $rel): string
    {
        $parts = $rel === '' ? [] : explode('/', $rel);
        $rest = [];
        while (true) {
            $candidate = $this->root.($parts ? '/'.implode('/', $parts) : '');
            $real = realpath($candidate);
            if ($real !== false) {
                break;
            }
            if (! $parts) {
                throw new RuntimeException('Repositório da revisão indisponível.');
            }
            array_unshift($rest, array_pop($parts));
        }
        if ($real !== $this->root && ! str_starts_with($real, $this->root.'/')) {
            throw new RuntimeException("Caminho fora do repositório: {$rel}");
        }
        $base = $real === $this->root ? '' : substr($real, strlen($this->root) + 1);

        return ltrim($base.($rest ? '/'.implode('/', $rest) : ''), '/');
    }

    /** Algum componente do caminho (dentro da raiz) é link simbólico. */
    protected function crossesLink(string $rel): bool
    {
        $current = $this->root;
        foreach ($rel === '' ? [] : explode('/', $rel) as $part) {
            $current .= '/'.$part;
            if (is_link($current)) {
                return true;
            }
            if (! file_exists($current)) {
                return false;
            }
        }

        return false;
    }

    protected function writable(string $path): string
    {
        $rel = $this->normalize($path);
        if ($rel === '') {
            throw new RuntimeException('Informe o caminho de um arquivo.');
        }
        $resolved = $this->resolved($rel);
        if (self::isReadOnly($rel) || self::isReadOnly($resolved)) {
            throw new RuntimeException("Arquivo somente leitura na revisão: {$rel}. Descreva no relatório a alteração necessária.");
        }
        if ($this->crossesLink($rel)) {
            throw new RuntimeException("O caminho {$rel} passa por um link simbólico: a revisão não altera arquivos por links.");
        }
        foreach (self::APPEND_ONLY_PREFIXES as $prefix) {
            $createdHere = array_key_exists($rel, $this->originals) && $this->originals[$rel] === null;
            if (str_starts_with($rel, $prefix) && file_exists($this->root.'/'.$rel) && ! $createdHere) {
                throw new RuntimeException("{$rel} já existia: migrations existentes não mudam. Crie uma migration nova para a correção.");
            }
        }

        return $rel;
    }

    // ------------------------------------------------------------------ ferramentas

    /** @param  list<string>  $args */
    protected function git(array $args, bool $allowFail = false): string
    {
        $res = Process::path($this->root)->timeout(60)->env(['LC_ALL' => 'C', 'GIT_TERMINAL_PROMPT' => '0', 'GIT_CONFIG_NOSYSTEM' => '1'])
            ->run(['git', '-c', 'safe.directory=*', '-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...$args]);
        if (! $res->successful() && ! $allowFail) {
            throw new RuntimeException('git: '.trim($res->errorOutput() ?: $res->output()));
        }

        return $res->output();
    }

    public function listFiles(string $path = '', ?string $pattern = null): string
    {
        $rel = $path === '' ? '' : $this->normalize($path);
        $out = $this->git(['ls-files', '--cached', '--others', '--exclude-standard', '--', $rel === '' ? '.' : $rel]);
        $files = array_values(array_filter(array_unique(explode("\n", trim($out))), function ($f) use ($pattern) {
            if ($f === '' || self::isHidden($f)) {
                return false;
            }

            return ! $pattern || fnmatch($pattern, $f) || fnmatch($pattern, basename($f));
        }));
        if (! $files) {
            return 'Nenhum arquivo encontrado.';
        }
        $total = count($files);

        return implode("\n", array_slice($files, 0, 500)).($total > 500 ? "\n… (".($total - 500).' arquivos omitidos; refine o caminho ou o padrão)' : '');
    }

    public function read(string $path, int $offset = 1, ?int $limit = null): string
    {
        $rel = $this->normalize($path);
        $file = $this->root.'/'.$rel;
        if (! is_file($file)) {
            throw new RuntimeException("Arquivo não encontrado: {$rel}");
        }
        if (filesize($file) > self::MAX_READ_BYTES) {
            throw new RuntimeException("Arquivo grande demais para leitura na revisão: {$rel}");
        }
        $content = (string) file_get_contents($file);
        if (str_contains($content, "\0")) {
            throw new RuntimeException("Arquivo binário: {$rel}");
        }
        $lines = explode("\n", $content);
        $offset = max(1, $offset);
        $limit = min(self::MAX_READ_LINES, max(1, $limit ?? self::MAX_READ_LINES));
        $slice = array_slice($lines, $offset - 1, $limit, true);
        $out = [];
        foreach ($slice as $i => $line) {
            $out[] = ($i + 1)."\t".mb_strimwidth($line, 0, 2000, '…');
        }
        $rest = count($lines) - ($offset - 1 + count($slice));

        return ($out ? implode("\n", $out) : '(arquivo vazio ou intervalo fora do arquivo)').($rest > 0 ? "\n… ({$rest} linhas restantes; use offset)" : '');
    }

    public function search(string $pattern, string $path = '', ?string $glob = null): string
    {
        if (strlen($pattern) > 500) {
            throw new RuntimeException('Padrão de busca longo demais.');
        }
        $rel = $path === '' ? '' : $this->normalize($path);
        if ($glob !== null && (str_contains($glob, '..') || str_starts_with($glob, '/') || str_contains($glob, ':'))) {
            throw new RuntimeException('Filtro de arquivos inválido.');
        }
        $spec = $glob ? ':(glob)'.($rel === '' ? '' : rtrim($rel, '/').'/').'**/'.$glob : ($rel === '' ? '.' : $rel);
        $out = $this->git(['grep', '-n', '-I', '-E', '--untracked', '--no-textconv', '-e', $pattern, '--', $spec, ':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/vendor/**'], allowFail: true);
        $lines = array_values(array_filter(explode("\n", trim($out)), fn ($l) => $l !== '' && ! self::isHidden(explode(':', $l, 2)[0])));
        if (! $lines) {
            return 'Nenhuma ocorrência.';
        }
        $total = count($lines);

        return $this->clip(implode("\n", array_map(fn ($l) => mb_strimwidth($l, 0, 400, '…'), array_slice($lines, 0, 300)))
            .($total > 300 ? "\n… (".($total - 300).' ocorrências omitidas)' : ''));
    }

    public function write(string $path, string $content): string
    {
        $rel = $this->writable($path);
        $file = $this->root.'/'.$rel;
        if (is_dir($file)) {
            throw new RuntimeException("{$rel} é uma pasta.");
        }
        $this->remember($rel);
        File::ensureDirectoryExists(dirname($file));
        file_put_contents($file, $content, LOCK_EX);

        return "Arquivo gravado: {$rel} (".(substr_count($content, "\n") + 1).' linhas).';
    }

    public function edit(string $path, string $old, string $new, bool $all = false): string
    {
        $rel = $this->writable($path);
        $file = $this->root.'/'.$rel;
        if (! is_file($file)) {
            throw new RuntimeException("Arquivo não encontrado: {$rel}");
        }
        if ($old === '') {
            throw new RuntimeException('old_string vazio; use write_file para criar arquivos.');
        }
        $content = (string) file_get_contents($file);
        $count = substr_count($content, $old);
        if ($count === 0) {
            throw new RuntimeException('old_string não encontrado no arquivo (confira espaços e quebras de linha; leia o arquivo de novo).');
        }
        if ($count > 1 && ! $all) {
            throw new RuntimeException("old_string aparece {$count} vezes; inclua mais contexto ou use replace_all.");
        }
        $this->remember($rel);
        $pos = strpos($content, $old);
        $updated = $all ? str_replace($old, $new, $content) : substr_replace($content, $new, (int) $pos, strlen($old));
        file_put_contents($file, $updated, LOCK_EX);

        return "Arquivo editado: {$rel} ({$count} ocorrência(s)).";
    }

    public function delete(string $path): string
    {
        $rel = $this->writable($path);
        if (! is_file($this->root.'/'.$rel)) {
            throw new RuntimeException("Arquivo não encontrado: {$rel}");
        }
        $this->remember($rel);
        File::delete($this->root.'/'.$rel);

        return "Arquivo removido: {$rel}";
    }

    /**
     * Aplica o resultado da correção automática de estilo (Pint) num arquivo PHP do backend, inclusive somente leitura
     * ou migration existente: o conteúdo vem do formatador, que só muda formatação, e não da IA. Continua recusando
     * áreas ocultas, links e o que não for PHP do backend. $before é o sha1 do conteúdo que o formatador recebeu.
     *
     * @return 'applied'|'unchanged'|'stale' gravado, já igual, ou não gravado porque o arquivo mudou desde o pedido
     */
    public function formatted(string $path, string $before, string $content): string
    {
        $rel = $this->normalize($path);
        if (! str_starts_with($rel, 'backend/') || ! str_ends_with($rel, '.php')) {
            throw new RuntimeException("A correção de estilo só altera arquivos PHP do backend: {$rel}");
        }
        if ($this->crossesLink($rel)) {
            throw new RuntimeException("O caminho {$rel} passa por um link simbólico: a revisão não altera arquivos por links.");
        }
        $file = $this->root.'/'.$rel;
        if (! is_file($file)) {
            return 'stale';
        }
        $current = (string) file_get_contents($file);
        if (sha1($current) !== $before) {
            return 'stale';
        }
        if ($current === $content) {
            return 'unchanged';
        }
        if (str_contains($content, "\0") || ! mb_check_encoding($content, 'UTF-8')) {
            throw new RuntimeException("Resultado inválido da correção de estilo: {$rel}");
        }
        $this->remember($rel);
        file_put_contents($file, $content, LOCK_EX);

        return 'applied';
    }

    /** O caminho (relativo, normalizado) pode ser alterado pela IA nesta revisão. */
    public function canWrite(string $rel): bool
    {
        try {
            $this->writable($rel);

            return true;
        } catch (RuntimeException) {
            return false;
        }
    }

    /**
     * Impressão do repositório: sha1 de cada arquivo que a revisão enxerga (versionados e novos não ignorados, sem
     * áreas ocultas nem links). Mostra alterações feitas fora da revisão, por outra pessoa ou sessão editando o mesmo
     * repositório.
     *
     * @return array<string, string>
     */
    public function fingerprint(): array
    {
        $out = $this->git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
        $map = [];
        foreach (array_unique(explode("\0", $out)) as $f) {
            if ($f === '' || self::isHidden($f)) {
                continue;
            }
            $path = $this->root.'/'.$f;
            if (! is_link($path) && is_file($path)) {
                $map[$f] = (string) sha1_file($path);
            }
        }
        ksort($map);

        return $map;
    }

    /**
     * @param  array<string, string>  $a
     * @param  array<string, string>  $b
     * @return list<string> caminhos diferentes entre duas impressões
     */
    public static function differences(array $a, array $b): array
    {
        $paths = array_unique(array_merge(array_keys($a), array_keys($b)));
        sort($paths);

        return array_values(array_filter($paths, fn ($p) => ($a[$p] ?? null) !== ($b[$p] ?? null)));
    }

    /** Guarda a impressão do início da revisão (uma vez: a retomada mantém a do começo). */
    public function recordBaseline(): void
    {
        if ($this->state('baseline') === null) {
            $this->saveState('baseline', $this->fingerprint());
        }
    }

    /** @return list<string> arquivos alterados fora desta revisão desde o início dela */
    public function foreignChanges(): array
    {
        $baseline = $this->state('baseline');
        if ($baseline === null) {
            return [];
        }

        return array_values(array_diff(self::differences($baseline, $this->fingerprint()), array_keys($this->originals)));
    }

    /**
     * Arquivos que a IA não pode alterar citados numa saída de verificação, pelo caminho completo ou pelo fim dele (as
     * ferramentas imprimem a partir da pasta do pacote: database/migrations/…, src/modules/…).
     *
     * @param  array<string, string>|null  $files  impressão do repositório (para não recalcular)
     * @return list<string>
     */
    public function protectedMentioned(string $output, ?array $files = null): array
    {
        preg_match_all('#[\w.@\[\]-]+(?:/[\w.@\[\]-]+)+\.[A-Za-z]{1,5}\b#u', $output, $m);
        $tokens = array_unique($m[0]);
        if (! $tokens) {
            return [];
        }
        $paths = array_keys($files ?? $this->fingerprint());
        $found = [];
        foreach ($tokens as $token) {
            $token = str_starts_with($token, './') ? substr($token, 2) : $token;
            foreach ($paths as $path) {
                if (($path === $token || str_ends_with($path, '/'.$token)) && ! $this->canWrite($path)) {
                    $found[$path] = true;
                }
            }
        }

        return array_keys($found);
    }

    /**
     * Estado da revisão guardado na pasta de estado (vale entre sessões da IA e retomadas).
     *
     * @return array<mixed>|null
     */
    public function state(string $name): ?array
    {
        $file = $this->stateDir.'/'.$name.'.json';
        $data = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;

        return is_array($data) ? $data : null;
    }

    /** @param  array<mixed>|null  $data */
    public function saveState(string $name, ?array $data): void
    {
        $file = $this->stateDir.'/'.$name.'.json';
        if ($data === null) {
            @unlink($file);

            return;
        }
        File::ensureDirectoryExists($this->stateDir, 0700);
        file_put_contents($file, (string) json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
    }

    /** Diff unificado das alterações desta revisão; com $path, só daquele arquivo. */
    public function diff(?string $path = null): string
    {
        $paths = $path ? [$this->normalize($path)] : array_keys($this->originals);
        $out = [];
        foreach ($paths as $rel) {
            if (! array_key_exists($rel, $this->originals)) {
                $out[] = "{$rel}: sem alterações nesta revisão.";

                continue;
            }
            $out[] = $this->fileDiff($rel) ?? "{$rel}: igual ao original.";
        }

        return $out ? $this->clip(implode("\n\n", $out)) : 'Nenhum arquivo alterado nesta revisão ainda.';
    }

    /** Diff de um arquivo alterado nesta revisão, ou null quando igual ao original. */
    public function fileDiff(string $rel, int $limit = self::MAX_OUTPUT): ?string
    {
        if (! array_key_exists($rel, $this->originals)) {
            return null;
        }
        File::ensureDirectoryExists($this->stateDir);
        $a = $this->stateDir.'/diff-a';
        $b = $this->stateDir.'/diff-b';
        $current = $this->root.'/'.$rel;
        File::put($a, (string) $this->originals[$rel]);
        File::put($b, is_file($current) && ! is_link($current) ? (string) file_get_contents($current) : '');
        $res = Process::timeout(30)->run(['git', 'diff', '--no-index', '--no-color', '--no-ext-diff', '--no-textconv', '-U3', '--', $a, $b]);
        File::delete([$a, $b]);
        $d = trim((string) preg_replace(['#a?'.preg_quote($a, '#').'#', '#b?'.preg_quote($b, '#').'#'], ["a/{$rel}", "b/{$rel}"], $res->output()));
        if ($d === '') {
            return null;
        }

        return mb_strlen($d) > $limit ? mb_substr($d, 0, $limit)."\n… (diff cortado)" : $d;
    }

    /** @return list<string> arquivos que ficaram diferentes do original nesta revisão */
    public function changedFiles(): array
    {
        return array_values(array_filter(array_keys($this->originals), function ($rel) {
            $file = $this->root.'/'.$rel;
            $now = is_file($file) && ! is_link($file) ? (string) file_get_contents($file) : null;

            return $now !== $this->originals[$rel];
        }));
    }

    /**
     * Alterações para o painel: caminho, tipo e diff (limitado).
     *
     * @return list<array{path: string, status: string, diff: string}>
     */
    public function changeSummary(): array
    {
        return array_map(function (string $rel) {
            $exists = is_file($this->root.'/'.$rel);
            $status = $this->originals[$rel] === null ? 'added' : ($exists ? 'modified' : 'deleted');

            return ['path' => $rel, 'status' => $status, 'diff' => (string) $this->fileDiff($rel, self::MAX_DIFF)];
        }, $this->changedFiles());
    }

    protected function remember(string $rel): void
    {
        if (array_key_exists($rel, $this->originals)) {
            return;
        }
        $file = $this->root.'/'.$rel;
        $original = is_file($file) ? (string) file_get_contents($file) : null;
        if ($original !== null && (str_contains($original, "\0") || ! mb_check_encoding($original, 'UTF-8'))) {
            throw new RuntimeException("Arquivo binário não pode ser alterado na revisão: {$rel}");
        }
        $this->originals[$rel] = $original;
        File::ensureDirectoryExists($this->stateDir, 0700);
        file_put_contents($this->stateDir.'/originals.json', (string) json_encode($this->originals, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
    }

    public function clip(string $s): string
    {
        return mb_strlen($s) > self::MAX_OUTPUT ? mb_substr($s, 0, self::MAX_OUTPUT)."\n… (saída cortada)" : $s;
    }
}
