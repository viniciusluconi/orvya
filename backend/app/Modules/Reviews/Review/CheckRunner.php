<?php

namespace App\Modules\Reviews\Review;

use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;

/**
 * Verificações do Orvya, sempre por nome fixo. Não rodam no executor de revisões (que tem os segredos da aplicação):
 * o pedido vai como arquivo para a pasta compartilhada com o contêiner review-checks, que copia o repositório para uma
 * área própria e roda `scripts/checks.sh <nome>` com PostgreSQL (RLS), Redis e MinIO de teste, sem rede externa e sem
 * credenciais reais. Os mesmos comandos rodam no CI.
 *
 * A validação final ({@see all()}) roda todas as verificações sobre uma única cópia do repositório: o resultado vale
 * para um só estado do código, mesmo com alguém editando ao mesmo tempo. A correção do estilo ({@see fixStyle()}) roda
 * o Pint no mesmo contêiner e devolve o conteúdo novo dos arquivos que ele mudou.
 *
 * Falha de infraestrutura (contêiner fora do ar mesmo depois da espera, cópia que não pôde ser preparada, dependências
 * diferentes das da imagem) volta com "infra": não é problema do código, e a revisão não tem como corrigi-la.
 */
class CheckRunner
{
    /** Nome => descrição. Precisa coincidir com scripts/checks.sh. */
    public const CHECKS = [
        'backend-style' => 'Estilo do backend (Pint, pint.json)',
        'backend-static' => 'Análise estática do backend (PHPStan, phpstan.neon)',
        'backend-tests' => 'Testes do backend (PHPUnit com PostgreSQL, RLS, Redis e MinIO de teste)',
        'frontend-types' => 'Tipos do frontend (TypeScript)',
        'frontend-lint' => 'Lint do frontend (TypeScript e tokens de design)',
        'frontend-tests' => 'Testes do frontend (Vitest)',
        'frontend-build' => 'Build de produção do frontend (Vite)',
        'services-tests' => 'Serviços Node (engine, realtime e court-browser)',
        'e2e-types' => 'Tipos dos testes de ponta a ponta (Playwright)',
    ];

    /** Verificações que aceitam filtro (só os testes do backend: --filter do PHPUnit). */
    public const FILTERABLE = ['backend-tests'];

    public const FILTER_RE = '/^[A-Za-z0-9_\\\\:.|\- ]{1,400}$/';

    /** Sinal de vida do contêiner de verificações (arquivo atualizado por ele). */
    public const DAEMON_FILE = 'daemon.json';

    public const DAEMON_STALE_SECONDS = 90;

    /** Códigos de saída do contêiner que indicam infraestrutura: cópia não preparada (3), dependências diferentes (4). */
    public const INFRA_CODES = [3, 4];

    /** Tamanho máximo do resultado da correção de estilo (bytes). */
    public const MAX_FIXED_BYTES = 64_000_000;

    /** Intervalo de espera pelo resultado (microssegundos). */
    public int $pollInterval = 1_000_000;

    public function __construct(protected ?string $dir = null, protected ?int $timeout = null, protected ?int $daemonWait = null) {}

    public function dir(): string
    {
        return rtrim($this->dir ?? (string) config('reviews.checks_dir'), '/');
    }

    /**
     * Situação do contêiner de verificações.
     *
     * @return array{available: bool, checkedAt: ?string, checks: list<string>}
     */
    public function daemon(): array
    {
        $file = $this->dir().'/'.self::DAEMON_FILE;
        $data = is_file($file) ? json_decode((string) @file_get_contents($file), true) : null;
        $at = is_array($data) && is_numeric($data['at'] ?? null) ? (int) $data['at'] : null;
        $fresh = $at !== null && time() - $at <= self::DAEMON_STALE_SECONDS;

        return [
            'available' => $fresh,
            'checkedAt' => $at !== null ? gmdate('Y-m-d\TH:i:s.000\Z', $at) : null,
            'checks' => is_array($data['checks'] ?? null) ? array_values(array_map('strval', $data['checks'])) : [],
        ];
    }

    public function available(): bool
    {
        return $this->daemon()['available'];
    }

    /**
     * Roda uma verificação e devolve o resultado. Enquanto espera, chama $beat (sinal de vida da revisão) e consulta
     * $stop (cancelamento ou prazo): com motivo, pede ao contêiner para interromper e devolve a falha. $from é a cópia
     * já preparada da validação final; sem ela, a cópia é tirada agora.
     *
     * @param  (callable(): void)|null  $beat
     * @param  (callable(): ?string)|null  $stop
     * @return array{ok: bool, output: string, seconds: int, infra?: bool}
     */
    public function run(string $check, ?string $filter = null, ?callable $beat = null, ?callable $stop = null, ?string $from = null): array
    {
        if (! isset(self::CHECKS[$check])) {
            return ['ok' => false, 'output' => "Verificação desconhecida: {$check}. Use: ".implode(', ', array_keys(self::CHECKS)), 'seconds' => 0];
        }
        $filter = $filter !== null ? trim($filter) : null;
        if ($filter !== null && $filter !== '') {
            if (! in_array($check, self::FILTERABLE, true)) {
                return ['ok' => false, 'output' => "A verificação {$check} não aceita filtro.", 'seconds' => 0];
            }
            if (! preg_match(self::FILTER_RE, $filter)) {
                return ['ok' => false, 'output' => 'Filtro inválido: use nomes de classes ou métodos de teste (letras, números, _, \\, :, ., - e | para alternativas).', 'seconds' => 0];
            }
        } else {
            $filter = null;
        }

        return $this->request(['check' => $check, 'filter' => $filter], $from, $beat, $stop);
    }

    /**
     * Correção automática do estilo do backend: o Pint (as mesmas regras de backend-style) roda numa cópia do
     * repositório, no contêiner de verificações. Devolve, para cada arquivo PHP do backend que ele mudou, o conteúdo
     * novo e o sha1 do conteúdo enviado: quem aplica confere que o arquivo não mudou desde o pedido.
     *
     * @param  (callable(): void)|null  $beat
     * @param  (callable(): ?string)|null  $stop
     * @return array{ok: bool, output: string, seconds: int, infra?: bool, files: array<string, array{before: string, content: string}>}
     */
    public function fixStyle(?callable $beat = null, ?callable $stop = null): array
    {
        $files = [];
        $result = $this->request(['op' => 'fix', 'check' => 'backend-style'], null, $beat, $stop, function (string $id, int $code) use (&$files): array {
            if ($code !== 0) {
                return [];
            }
            $parsed = self::readFixed($this->dir()."/{$id}.fixed.json");
            if ($parsed === null) {
                return ['ok' => false, 'infra' => true, 'output' => 'O contêiner de verificações não devolveu o resultado da correção de estilo.'];
            }
            $files = $parsed;

            return [];
        });

        return $result + ['files' => $files];
    }

    /**
     * Resultado da correção de estilo, validado: caminhos PHP do backend, sha1 e conteúdo em base64.
     *
     * @return array<string, array{before: string, content: string}>|null
     */
    public static function readFixed(string $file): ?array
    {
        if (! is_file($file) || filesize($file) > self::MAX_FIXED_BYTES) {
            return null;
        }
        $data = json_decode((string) file_get_contents($file), true);
        if (! is_array($data) || ! is_array($data['files'] ?? null)) {
            return null;
        }
        $out = [];
        foreach ($data['files'] as $f) {
            $path = is_array($f) ? ($f['path'] ?? null) : null;
            $before = is_array($f) ? ($f['before'] ?? null) : null;
            $content = is_array($f) && is_string($f['content'] ?? null) ? base64_decode($f['content'], true) : false;
            if (! is_string($path) || ! str_starts_with($path, 'backend/') || ! str_ends_with($path, '.php') || ! is_string($before) || ! preg_match('/^[0-9a-f]{40}$/', $before) || $content === false) {
                return null;
            }
            $out[$path] = ['before' => $before, 'content' => $content];
        }

        return $out;
    }

    /**
     * Um pedido ao contêiner de verificações. $collect lê respostas extras antes da limpeza (o que devolve prevalece
     * sobre o resultado).
     *
     * @param  array<string, mixed>  $payload
     * @param  (callable(): void)|null  $beat
     * @param  (callable(): ?string)|null  $stop
     * @param  (callable(string, int): array<string, mixed>)|null  $collect
     * @return array{ok: bool, output: string, seconds: int, infra?: bool}
     */
    protected function request(array $payload, ?string $from, ?callable $beat, ?callable $stop, ?callable $collect = null): array
    {
        $started = time();
        if (($unavailable = $this->waitForDaemon($beat, $stop)) !== null) {
            return $unavailable + ['seconds' => time() - $started];
        }

        $dir = $this->dir();
        $id = strtolower((string) Str::ulid());
        try {
            $from !== null ? $this->linkSnapshot($from, "{$dir}/{$id}.tar") : $this->snapshot("{$dir}/{$id}.tar");
        } catch (\Throwable $e) {
            $this->cleanup($id);

            return ['ok' => false, 'infra' => true, 'output' => 'Não foi possível preparar a cópia do repositório: '.$e->getMessage(), 'seconds' => time() - $started];
        }
        File::put("{$dir}/{$id}.tmp", (string) json_encode($payload));
        rename("{$dir}/{$id}.tmp", "{$dir}/{$id}.req");
        $deadline = time() + ($this->timeout ?? (int) config('reviews.check_timeout', 3600));
        $lastBeat = time();
        $reason = null;
        while (! is_file("{$dir}/{$id}.status")) {
            if (time() > $deadline) {
                $reason = 'tempo limite da verificação esgotado';
            } elseif ($stop && ($why = $stop()) !== null) {
                $reason = $why;
            }
            if ($reason !== null) {
                @touch("{$dir}/{$id}.cancel");
                // O contêiner encerra a verificação e grava o status; se não gravar, o pedido é abandonado.
                for ($i = 0; $i < 30 && ! is_file("{$dir}/{$id}.status"); $i++) {
                    usleep($this->pollInterval);
                }
                $this->cleanup($id);

                return ['ok' => false, 'output' => "Verificação interrompida: {$reason}.", 'seconds' => time() - $started];
            }
            if ($beat && time() - $lastBeat >= 30) {
                $lastBeat = time();
                $beat();
            }
            usleep($this->pollInterval);
        }
        $code = (int) trim((string) @file_get_contents("{$dir}/{$id}.status"));
        $output = (string) @file_get_contents("{$dir}/{$id}.out");
        $extra = $collect ? $collect($id, $code) : [];
        $this->cleanup($id);
        $result = ['ok' => $code === 0, 'output' => self::tail($output), 'seconds' => time() - $started];
        if (in_array($code, self::INFRA_CODES, true)) {
            $result['infra'] = true;
        }

        return $extra + $result;
    }

    /**
     * Contêiner fora do ar (reinício, nova versão): espera ele voltar, mantendo o sinal de vida, por até
     * reviews.checks_wait_seconds. Devolve null quando disponível, ou a falha.
     *
     * @return array{ok: false, output: string, infra?: bool}|null
     */
    protected function waitForDaemon(?callable $beat, ?callable $stop): ?array
    {
        if ($this->available()) {
            return null;
        }
        $wait = max(0, $this->daemonWait ?? (int) config('reviews.checks_wait_seconds', 900));
        $until = time() + $wait;
        $lastBeat = time();
        while (time() < $until) {
            if ($stop && ($why = $stop()) !== null) {
                return ['ok' => false, 'output' => "Verificação interrompida: {$why}."];
            }
            if ($beat && time() - $lastBeat >= 30) {
                $lastBeat = time();
                $beat();
            }
            usleep(max(1000, $this->pollInterval));
            if ($this->available()) {
                return null;
            }
        }

        return ['ok' => false, 'infra' => true, 'output' => 'O contêiner de verificações (review-checks) não está em execução'.($wait > 0 ? ' (aguardado por '.max(1, intdiv($wait, 60)).' min)' : '').'. Suba o perfil review do Docker Compose.'];
    }

    /**
     * Todas as verificações obrigatórias, em ordem (validação final do "íntegro"), sobre uma única cópia do código.
     * Para na primeira falha de infraestrutura: as demais também não rodariam.
     *
     * @param  (callable(string, array{ok: bool, output: string, seconds: int, infra?: bool}): void)|null  $after
     * @return array<string, array{ok: bool, output: string, seconds: int, infra?: bool}>
     */
    public function all(?callable $beat = null, ?callable $stop = null, ?callable $after = null): array
    {
        $results = [];
        $snapshot = null;
        try {
            $snapshot = $this->sharedSnapshot();
        } catch (\Throwable $e) {
            $check = array_key_first(self::CHECKS);
            $results[$check] = ['ok' => false, 'infra' => true, 'output' => 'Não foi possível preparar a cópia do repositório: '.$e->getMessage(), 'seconds' => 0];
            if ($after) {
                $after($check, $results[$check]);
            }

            return $results;
        }
        try {
            foreach (array_keys(self::CHECKS) as $check) {
                $results[$check] = $this->run($check, null, $beat, $stop, $snapshot);
                if ($after) {
                    $after($check, $results[$check]);
                }
                if (($stop && $stop() !== null) || ! empty($results[$check]['infra'])) {
                    break;
                }
            }
        } finally {
            if ($snapshot !== null) {
                @unlink($snapshot);
            }
        }

        return $results;
    }

    /** Cópia única da validação final, na pasta compartilhada; cada pedido recebe um link para ela. */
    protected function sharedSnapshot(): ?string
    {
        $file = $this->dir().'/snapshot-'.strtolower((string) Str::ulid()).'.tar';
        $this->snapshot($file);

        return $file;
    }

    /** Pedido a partir da cópia da validação final (link no mesmo disco; senão, cópia do arquivo). */
    protected function linkSnapshot(string $from, string $to): void
    {
        if (! is_file($from)) {
            throw new \RuntimeException('a cópia da validação final não existe mais.');
        }
        // Renova a data: a limpeza do contêiner apaga pacotes parados há horas.
        @touch($from);
        if (! @link($from, $to) && ! @copy($from, $to)) {
            throw new \RuntimeException('não foi possível reaproveitar a cópia da validação final.');
        }
    }

    /**
     * Cópia dos arquivos que a revisão pode usar (versionados e novos não ignorados, sem áreas ocultas nem links), num
     * pacote para o contêiner de verificações. Segredos, .git e dependências nunca saem do executor.
     */
    public function snapshot(string $tar, ?string $root = null): void
    {
        $root = rtrim($root ?? (string) config('reviews.workspace'), '/');
        $git = Process::path($root)->timeout(60)->env(['GIT_CONFIG_NOSYSTEM' => '1', 'LC_ALL' => 'C'])
            ->run(['git', '-c', 'safe.directory=*', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard']);
        if (! $git->successful()) {
            throw new \RuntimeException('git ls-files falhou: '.trim($git->errorOutput()));
        }
        $files = array_values(array_filter(array_unique(explode("\0", $git->output())), static function (string $f) use ($root) {
            $path = $root.'/'.$f;

            return $f !== '' && ! ReviewWorkspace::isHidden($f) && is_file($path) && ! is_link($path);
        }));
        $list = $tar.'.list';
        File::put($list, implode("\0", $files));
        $res = Process::path($root)->timeout(120)->run(['tar', '--null', '--no-recursion', '-T', $list, '-cf', $tar]);
        @unlink($list);
        if (! $res->successful()) {
            @unlink($tar);
            throw new \RuntimeException('tar falhou: '.trim(mb_substr($res->errorOutput(), 0, 300)));
        }
    }

    protected function cleanup(string $id): void
    {
        $dir = $this->dir();
        foreach (['req', 'tmp', 'running', 'out', 'status', 'cancel', 'tar', 'tar.list', 'fixed.json'] as $ext) {
            @unlink("{$dir}/{$id}.{$ext}");
        }
    }

    /** Fim da saída, sem códigos de cor. */
    public static function tail(string $output, int $max = 12_000): string
    {
        $clean = (string) preg_replace('/\e\[[0-9;?]*[A-Za-z]/', '', $output);

        return mb_strlen($clean) > $max ? '… '.mb_substr($clean, -$max) : $clean;
    }
}
