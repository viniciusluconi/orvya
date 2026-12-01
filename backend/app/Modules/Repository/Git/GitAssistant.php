<?php

namespace App\Modules\Repository\Git;

use RuntimeException;

/**
 * Commit e envio ao GitHub, sempre por ação explícita de um administrador (Super Admin › Repositório):
 * - commit(): um commit com tudo o que está pendente, com a mensagem informada;
 * - sync(): busca o GitHub, integra o remoto se estiver à frente (merge, sem reescrever histórico) e envia. Nunca usa
 *   push forçado nem rebase; com conflito, o merge é desfeito e a resolução fica manual, no servidor;
 * - pull(): a mesma integração do GitHub, sem enviar nada (Super Admin › Alterar versão, antes de publicar).
 */
class GitAssistant
{
    public function __construct(protected GitRepository $git) {}

    /**
     * @param  array{name: string, email: string}  $author
     * @return array{commits: list<array{sha: string, message: string, files: int}>, message: string}
     */
    public function commit(array $author, string $message): array
    {
        $message = trim($message);
        if ($message === '') {
            throw new RuntimeException('Informe a mensagem do commit.');
        }
        $pending = $this->git->pending();
        if (! $pending) {
            throw new RuntimeException('Não há alterações pendentes para commitar.');
        }
        // Com merge/rebase interrompido ou conflito, o "reset" abaixo desfaria a operação e os marcadores de conflito
        // seriam commitados; em HEAD destacado os commits ficariam fora de qualquer branch.
        if ($problem = $this->git->localProblem()) {
            throw new RuntimeException($problem);
        }
        if (! $this->git->validBranch($this->git->branch())) {
            throw new RuntimeException('O repositório não está em uma branch (HEAD destacado). Faça checkout de uma branch no servidor antes de commitar.');
        }
        $lines = preg_split('/\R/', $message) ?: [$message];
        $plan = [['subject' => mb_substr(trim((string) array_shift($lines)), 0, 100), 'body' => trim(implode("\n", $lines)), 'files' => $pending]];

        // Índice limpo: cada commit leva só os arquivos do seu grupo, mesmo que algo já estivesse em stage.
        $this->git->run(['reset', '--quiet']);
        $created = [];
        foreach ($plan as $c) {
            $paths = [];
            foreach ($c['files'] as $f) {
                $paths[] = $f['path'];
                if ($f['from']) {
                    $paths[] = $f['from'];
                }
            }
            $this->git->run(['add', '--all', '--', ...array_values(array_unique($paths))]);
            if ($this->git->run(['diff', '--cached', '--quiet'], check: false)->successful()) {
                continue;
            }
            $args = ['-c', 'user.name='.$author['name'], '-c', 'user.email='.$author['email'], 'commit', '--quiet', '--no-verify', '-m', $c['subject']];
            if ($c['body'] !== '') {
                $args = [...$args, '-m', $c['body']];
            }
            $this->git->run($args);
            $created[] = ['sha' => $this->git->out(['rev-parse', '--short', 'HEAD']), 'message' => $c['subject'], 'files' => count($c['files'])];
        }
        if (! $created) {
            throw new RuntimeException('Nenhum commit foi criado.');
        }

        return ['commits' => $created, 'message' => count($created).' commit(s) criado(s) na branch '.$this->git->branch().'. Nada foi enviado ao GitHub.'];
    }

    /**
     * @param  array{name: string, email: string}  $author
     * @return array{merged: int, pushed: int, message: string}
     */
    public function sync(array $author): array
    {
        if (! $this->git->hasToken()) {
            throw new RuntimeException('Configure e ligue o token do GitHub em Super Admin › Repositório para enviar.');
        }
        if ($problem = $this->git->problem()) {
            throw new RuntimeException($problem);
        }
        if ($this->git->pending()) {
            throw new RuntimeException('Há alterações sem commit. Crie o commit antes de enviar.');
        }
        $branch = $this->git->branch();
        $this->git->fetch();
        ['merged' => $merged, 'aheadBehind' => $ab] = $this->integrate($author, $branch);

        $pushed = 0;
        if ($ab['ahead'] > 0 || ! $ab['remote']) {
            $pushed = $ab['ahead'];
            $this->git->run(['push', '--quiet', '--no-verify', 'origin', "HEAD:refs/heads/{$branch}"], auth: true, timeout: 180);
            $this->git->fetch();
        }

        $parts = [];
        if ($merged) {
            $parts[] = "{$merged} commit(s) do GitHub integrado(s)";
        }
        if ($pushed) {
            $parts[] = "{$pushed} commit(s) enviado(s) para origin/{$branch}";
        }
        $message = $parts ? ucfirst(implode('; ', $parts)).'.' : 'Já estava sincronizado com o GitHub.';
        if ($merged) {
            $message .= ' Vieram alterações do GitHub: confira dependências e migrations antes de publicar.';
        }

        return ['merged' => $merged, 'pushed' => $pushed, 'message' => $message];
    }

    /**
     * Integra origin/<branch> por merge quando o GitHub está à frente (avanço direto quando possível). Conflito ou
     * qualquer falha desfaz o merge. Espera o fetch já feito.
     *
     * @param  array{name: string, email: string}  $author
     * @return array{merged: int, aheadBehind: array{ahead: int, behind: int, remote: bool}}
     */
    protected function integrate(array $author, string $branch): array
    {
        $identity = ['-c', 'user.name='.$author['name'], '-c', 'user.email='.$author['email']];
        $ab = $this->git->aheadBehind();
        $merged = 0;

        if ($ab['behind'] > 0) {
            $merged = $ab['behind'];
            $res = $this->git->run([...$identity, 'merge', '--no-edit', '--no-verify', "origin/{$branch}"], check: false);
            if (! $res->successful()) {
                $conflicts = array_values(array_filter(explode("\n", $this->git->out(['diff', '--name-only', '--diff-filter=U']))));
                $this->abortMerge();
                if ($conflicts) {
                    throw new RuntimeException('Conflitos com o GitHub em '.implode(', ', array_slice($conflicts, 0, 20)).': o merge foi desfeito e nada foi alterado. Resolva os conflitos manualmente no servidor.');
                }
                throw new RuntimeException('Falha ao integrar o GitHub: '.$this->git->clean($res->errorOutput() ?: $res->output()));
            }
            $ab = $this->git->aheadBehind();
        }

        return ['merged' => $merged, 'aheadBehind' => $ab];
    }

    /**
     * Traz do GitHub os commits novos da branch atual para a pasta da instalação, sem enviar nada. Exige o repositório
     * sem alterações pendentes, para o merge nunca misturar o que veio do GitHub com o que ainda não tem commit.
     *
     * @param  array{name: string, email: string}  $author
     * @return array{merged: int, ahead: int, message: string}
     */
    public function pull(array $author): array
    {
        if (! $this->git->hasToken()) {
            throw new RuntimeException('Configure e ligue o token do GitHub em Super Admin › Repositório para trazer as alterações.');
        }
        if ($problem = $this->git->problem()) {
            throw new RuntimeException($problem);
        }
        if ($this->git->pending()) {
            throw new RuntimeException('Há alterações sem commit. Crie o commit antes de trazer as alterações do GitHub.');
        }
        $branch = $this->git->branch();
        $this->git->fetch();
        if (! $this->git->aheadBehind()['remote']) {
            throw new RuntimeException("A branch {$branch} não existe no GitHub. Use “Enviar ao GitHub” para criá-la.");
        }
        ['merged' => $merged, 'aheadBehind' => $ab] = $this->integrate($author, $branch);

        if (! $merged) {
            $message = "Já está em dia com o GitHub (origin/{$branch}).";
        } else {
            $message = "{$merged} commit(s) do GitHub integrado(s) na branch {$branch}"
                .'. Nada foi enviado ao GitHub. Confira dependências e migrations antes de publicar.';
        }
        if ($ab['ahead'] > 0) {
            $message .= " Há {$ab['ahead']} commit(s) local(is) a enviar.";
        }

        return ['merged' => $merged, 'ahead' => $ab['ahead'], 'message' => $message];
    }

    protected function abortMerge(): void
    {
        $this->git->run(['merge', '--abort'], check: false);
    }
}
