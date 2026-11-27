<?php

namespace App\Modules\Reviews\Git;

use Illuminate\Contracts\Process\ProcessResult;
use Illuminate\Process\Exceptions\ProcessTimedOutException;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Operações git no repositório local do Orvya (a raiz com backend/, frontend/, services/ e tests/, montada no executor
 * de revisões). O token do GitHub vai só no cabeçalho da requisição, pelo ambiente do processo (GIT_CONFIG_*): nunca
 * fica gravado no .git nem aparece na linha de comando.
 */
class GitRepository
{
    /** Status de `git status --porcelain` que indicam arquivo em conflito (não mesclado). */
    public const UNMERGED = ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'];

    public function __construct(protected string $path, protected ?string $token = null) {}

    public function withToken(?string $token): self
    {
        return new self($this->path, $token);
    }

    public function path(): string
    {
        return rtrim($this->path, '/');
    }

    public function hasToken(): bool
    {
        return (bool) $this->token;
    }

    public function isRepo(): bool
    {
        return file_exists($this->path().'/.git') && $this->run(['rev-parse', '--is-inside-work-tree'], check: false)->successful();
    }

    /** @param  list<string>  $args */
    public function run(array $args, bool $auth = false, int $timeout = 60, bool $check = true): ProcessResult
    {
        // Sem hooks nem fsmonitor do repositório: nada versionado ou configurado ali roda com as permissões do executor.
        $base = ['git', '-c', 'safe.directory=*', '-c', 'core.quotePath=false', '-c', 'credential.helper=', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false'];
        // GIT_OPTIONAL_LOCKS=0: consultas (status) não regravam o índice. O laço do executor lê o repositório enquanto a
        // tarefa de commit roda em outro processo, e um index.lock opcional faria o "git add" dela falhar.
        $env = ['GIT_TERMINAL_PROMPT' => '0', 'LC_ALL' => 'C', 'GIT_ASKPASS' => 'echo', 'SSH_ASKPASS' => 'echo', 'GIT_OPTIONAL_LOCKS' => '0'];
        if ($auth && $this->token) {
            // Pelo ambiente (git >= 2.31), não por "-c": a linha de comando aparece no `ps` e na mensagem de tempo limite.
            $env += ['GIT_CONFIG_COUNT' => '1', 'GIT_CONFIG_KEY_0' => 'http.extraHeader', 'GIT_CONFIG_VALUE_0' => 'Authorization: Basic '.base64_encode('x-access-token:'.$this->token)];
        }
        try {
            $res = Process::path($this->path())->timeout($timeout)->env($env)->run([...$base, ...$args]);
        } catch (ProcessTimedOutException) {
            throw new RuntimeException('git '.$this->command($args).": tempo limite de {$timeout} s esgotado (sem resposta do GitHub).");
        }
        if ($check && ! $res->successful()) {
            throw new RuntimeException('git '.$this->command($args).': '.$this->clean($res->errorOutput() ?: $res->output()));
        }

        return $res;
    }

    /** @param  list<string>  $args */
    protected function command(array $args): string
    {
        for ($i = 0; $i < count($args); $i++) {
            if ($args[$i] === '-c') {
                $i++;

                continue;
            }

            return (string) $args[$i];
        }

        return '';
    }

    /** @param  list<string>  $args */
    public function out(array $args, bool $auth = false, int $timeout = 60): string
    {
        return trim($this->run($args, $auth, $timeout)->output());
    }

    public function branch(): string
    {
        return $this->out(['rev-parse', '--abbrev-ref', 'HEAD']);
    }

    public function remoteUrl(): ?string
    {
        $url = trim($this->run(['remote', 'get-url', 'origin'], check: false)->output());

        return $url !== '' ? self::stripUrlCredentials($url) : null;
    }

    public static function stripUrlCredentials(string $text): string
    {
        return (string) preg_replace('#([a-z][a-z0-9+.-]*://)[^/@\s]+@#i', '$1', $text);
    }

    /** @return list<string> */
    public function conflicts(): array
    {
        return array_values(array_map(fn ($f) => $f['path'], array_filter($this->pending(), fn ($f) => in_array($f['status'], self::UNMERGED, true))));
    }

    public function operationInProgress(): ?string
    {
        $dir = $this->out(['rev-parse', '--absolute-git-dir']);
        foreach (['MERGE_HEAD' => 'merge', 'rebase-merge' => 'rebase', 'rebase-apply' => 'rebase', 'CHERRY_PICK_HEAD' => 'cherry-pick', 'REVERT_HEAD' => 'revert'] as $file => $op) {
            if (file_exists("{$dir}/{$file}")) {
                return $op;
            }
        }

        return null;
    }

    public function validBranch(string $branch): bool
    {
        return $branch !== '' && $branch !== 'HEAD' && ! str_starts_with($branch, '-')
            && $this->run(['check-ref-format', "refs/heads/{$branch}"], check: false)->successful();
    }

    /** Impedimento para commit e envio (sem origin, HEAD destacado, operação ou conflito pendente), ou null. */
    public function problem(): ?string
    {
        if (! $this->remoteUrl()) {
            return 'O repositório não tem remote "origin". Configure o remote do GitHub no servidor (git remote add origin ...) para enviar.';
        }
        if (! $this->validBranch($this->branch())) {
            return 'O repositório não está em uma branch (HEAD destacado ou nome inválido). Faça checkout de uma branch no servidor.';
        }

        return $this->localProblem();
    }

    public function localProblem(): ?string
    {
        if ($op = $this->operationInProgress()) {
            return "Há um {$op} em andamento no repositório. Conclua ou aborte no servidor (git {$op} --continue ou --abort) antes de continuar.";
        }
        if ($conflicts = $this->conflicts()) {
            return 'Há '.count($conflicts).' arquivo(s) em conflito ('.Str::limit(implode(', ', $conflicts), 200).'). Resolva no servidor antes de continuar.';
        }

        return null;
    }

    /** @return list<array{status: string, path: string, from: string|null}> */
    public function pending(): array
    {
        $raw = $this->run(['status', '--porcelain=v1', '-z', '--untracked-files=all'])->output();
        $parts = explode("\0", rtrim($raw, "\0"));
        $files = [];
        for ($i = 0; $i < count($parts); $i++) {
            $entry = $parts[$i];
            if (strlen($entry) < 4) {
                continue;
            }
            $status = substr($entry, 0, 2);
            $from = null;
            if ($status[0] === 'R' || $status[0] === 'C') {
                $from = $parts[++$i] ?? null;
            }
            $files[] = ['status' => trim($status) ?: $status, 'path' => substr($entry, 3), 'from' => $from];
        }

        return $files;
    }

    public function fetch(): void
    {
        $this->run(['fetch', '--quiet', '--prune', 'origin'], auth: true, timeout: 120);
    }

    /** @return array{ahead: int, behind: int, remote: bool} */
    public function aheadBehind(): array
    {
        $branch = $this->branch();
        $remote = $branch !== 'HEAD' && $this->run(['rev-parse', '--verify', '--quiet', "refs/remotes/origin/{$branch}"], check: false)->successful();
        if (! $remote) {
            return ['ahead' => (int) $this->out(['rev-list', '--count', 'HEAD']), 'behind' => 0, 'remote' => false];
        }
        [$ahead, $behind] = array_map('intval', preg_split('/\s+/', $this->out(['rev-list', '--left-right', '--count', "HEAD...origin/{$branch}"])) ?: [0, 0]);

        return ['ahead' => $ahead, 'behind' => $behind, 'remote' => true];
    }

    /**
     * Situação do repositório para o painel (Revisões por IA › Repositório).
     *
     * @return array{checkedAt: string, isRepo: bool, branch: ?string, remoteUrl: ?string, head: ?string, pending: int, files: list<string>, ahead: ?int, behind: ?int, problem: ?string, error: ?string}
     */
    public function status(bool $fetch = true): array
    {
        $now = now()->utc()->format('Y-m-d\TH:i:s.v\Z');
        if (! $this->isRepo()) {
            return ['checkedAt' => $now, 'isRepo' => false, 'branch' => null, 'remoteUrl' => null, 'head' => null, 'pending' => 0, 'files' => [], 'ahead' => null, 'behind' => null, 'problem' => 'O diretório do executor não é um repositório git.', 'error' => null];
        }
        $problem = $this->problem();
        $error = null;
        if (! $problem && $fetch) {
            try {
                $this->fetch();
            } catch (\Throwable $e) {
                $error = ! $this->hasToken() && preg_match('/Username|Authentication|could not read|403|401/i', $e->getMessage())
                    ? 'O GitHub pediu autenticação. Configure o token em Revisões por IA › Repositório.'
                    : 'Não foi possível consultar o GitHub: '.$this->clean($e->getMessage());
            }
        }
        $pending = $this->pending();
        $ab = $this->validBranch($this->branch()) ? $this->aheadBehind() : ['ahead' => null, 'behind' => null, 'remote' => false];

        return [
            'checkedAt' => $now,
            'isRepo' => true,
            'branch' => $this->branch(),
            'remoteUrl' => $this->remoteUrl(),
            'head' => $this->out(['log', '-1', '--pretty=format:%h %s']) ?: null,
            'pending' => count($pending),
            'files' => array_slice(array_map(fn ($f) => $f['status'].' '.$f['path'], $pending), 0, 200),
            'ahead' => $ab['remote'] ? $ab['ahead'] : null,
            'behind' => $ab['remote'] ? $ab['behind'] : null,
            'problem' => $problem,
            'error' => $error,
        ];
    }

    /** Remove o token de mensagens de erro e limita o tamanho. */
    public function clean(string $message): string
    {
        if ($this->token) {
            $message = str_replace([$this->token, base64_encode('x-access-token:'.$this->token)], '••••', $message);
        }

        return Str::limit(trim(self::stripUrlCredentials($message)), 400);
    }
}
