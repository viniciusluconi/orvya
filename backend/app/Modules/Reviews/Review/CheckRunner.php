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

    /** Intervalo de espera pelo resultado (microssegundos). */
    public int $pollInterval = 1_000_000;

    public function __construct(protected ?string $dir = null, protected ?int $timeout = null) {}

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
     * $stop (cancelamento ou prazo): com motivo, pede ao contêiner para interromper e devolve a falha.
     *
     * @param  (callable(): void)|null  $beat
     * @param  (callable(): ?string)|null  $stop
     * @return array{ok: bool, output: string, seconds: int}
     */
    public function run(string $check, ?string $filter = null, ?callable $beat = null, ?callable $stop = null): array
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
        if (! $this->available()) {
            return ['ok' => false, 'output' => 'O contêiner de verificações (review-checks) não está em execução. Suba o perfil review do Docker Compose.', 'seconds' => 0];
        }

        $dir = $this->dir();
        $id = strtolower((string) Str::ulid());
        $started = time();
        try {
            $this->snapshot("{$dir}/{$id}.tar");
        } catch (\Throwable $e) {
            $this->cleanup($id);

            return ['ok' => false, 'output' => 'Não foi possível preparar a cópia do repositório: '.$e->getMessage(), 'seconds' => 0];
        }
        File::put("{$dir}/{$id}.tmp", (string) json_encode(['check' => $check, 'filter' => $filter]));
        rename("{$dir}/{$id}.tmp", "{$dir}/{$id}.req");
        $deadline = $started + ($this->timeout ?? (int) config('reviews.check_timeout', 3600));
        $lastBeat = $started;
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
        $this->cleanup($id);

        return ['ok' => $code === 0, 'output' => self::tail($output), 'seconds' => time() - $started];
    }

    /**
     * Todas as verificações obrigatórias, em ordem (validação final do "íntegro").
     *
     * @param  (callable(string, array{ok: bool, output: string, seconds: int}): void)|null  $after
     * @return array<string, array{ok: bool, output: string, seconds: int}>
     */
    public function all(?callable $beat = null, ?callable $stop = null, ?callable $after = null): array
    {
        $results = [];
        foreach (array_keys(self::CHECKS) as $check) {
            $results[$check] = $this->run($check, null, $beat, $stop);
            if ($after) {
                $after($check, $results[$check]);
            }
            if ($stop && $stop() !== null) {
                break;
            }
        }

        return $results;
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
        foreach (['req', 'tmp', 'running', 'out', 'status', 'cancel', 'tar', 'tar.list'] as $ext) {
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
