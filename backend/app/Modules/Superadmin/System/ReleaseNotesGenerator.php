<?php

namespace App\Modules\Superadmin\System;

use App\Modules\Reviews\Ai\AnthropicService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Process;
use RuntimeException;

/**
 * Gera "Notas da revisão" e "Alterações realizadas" da troca de versão a partir do que mudou no repositório desde a
 * última versão concluída (commits, arquivos e diff), com a integração Anthropic. Roda no executor de revisões, que
 * tem o repositório montado (tarefa release.notes do AdminTaskService).
 */
class ReleaseNotesGenerator
{
    /** Limite do diff enviado ao modelo (caracteres). */
    public const DIFF_LIMIT = 120_000;

    /** Caminhos que não ajudam a descrever a versão (ou não devem sair do servidor). */
    public const EXCLUDE = [
        ':(exclude)backend/composer.lock', ':(exclude)frontend/pnpm-lock.yaml', ':(exclude)**/package-lock.json', ':(exclude)**/dist',
        ':(exclude)*.min.js', ':(exclude)*.map', ':(exclude).env*', ':(exclude)**/.env*', ':(exclude)review', ':(exclude)backend/tests/Fixtures',
    ];

    public function __construct(protected AnthropicService $ai, protected string $repo, protected ?Carbon $since = null) {}

    /**
     * @param  'notes'|'changes'  $kind
     * @param  array{version?: string|null, current?: string|null, notes?: string|null, changes?: string|null}  $input
     */
    public function generate(string $kind, array $input): string
    {
        $context = $this->context();
        if (trim($context['log'].$context['files'].$context['diff']) === '') {
            throw new RuntimeException('Nenhuma alteração encontrada no repositório desde a última versão.');
        }
        $text = $this->ai->complete($this->system($kind), $this->prompt($kind, $input, $context));

        return $kind === 'changes' ? $this->cleanList($text) : mb_substr(trim($text), 0, 5000);
    }

    /** @return array{since: string|null, log: string, files: string, diff: string, truncated: bool} */
    public function context(): array
    {
        $since = $this->since?->copy()->utc()->toIso8601String();
        $base = $since ? trim($this->git(['rev-list', '-1', '--before='.$since, 'HEAD'])) : '';
        $log = $since
            ? $this->git(['log', '--no-merges', '--since='.$since, '--pretty=format:- %s%n%b', '-n', '200'])
            : $this->git(['log', '--no-merges', '--pretty=format:- %s%n%b', '-n', '30']);
        // Diff da árvore de trabalho contra a base: cobre os commits desde a última versão e o que ainda não foi commitado.
        $ref = $base !== '' ? $base : 'HEAD';
        $files = trim($this->git(['diff', '--stat=200', $ref, '--', '.', ...self::EXCLUDE])."\n".$this->untracked());
        $diff = $this->git(['diff', '--no-color', '-U2', $ref, '--', '.', ...self::EXCLUDE]);
        $truncated = strlen($diff) > self::DIFF_LIMIT;

        return ['since' => $since, 'log' => trim($log), 'files' => $files, 'diff' => $truncated ? substr($diff, 0, self::DIFF_LIMIT) : $diff, 'truncated' => $truncated];
    }

    protected function untracked(): string
    {
        $list = array_filter(array_map('trim', explode("\n", $this->git(['ls-files', '--others', '--exclude-standard', '--', '.', ...self::EXCLUDE]))));

        return $list ? "Arquivos novos ainda não versionados:\n".implode("\n", array_slice($list, 0, 200)) : '';
    }

    /** @param  string[]  $args */
    protected function git(array $args): string
    {
        $res = Process::path($this->repo)->timeout(60)->run(['git', '-c', 'safe.directory=*', '-c', 'core.quotePath=false', ...$args]);
        if (! $res->successful()) {
            throw new RuntimeException('Não foi possível ler o histórico do Git: '.mb_strimwidth(trim($res->errorOutput()), 0, 200, '…'));
        }

        return $res->output();
    }

    protected function system(string $kind): string
    {
        $common = 'Você redige textos de versão do Orvya, um SaaS brasileiro de gestão para escritórios de advocacia (processos, prazos, '
            .'publicações, agenda, documentos, financeiro, portal do cliente e painel Super Admin com contas, planos, cobranças e integrações). '
            .'Escreva em português do Brasil, em linguagem clara para administradores do sistema, focando no efeito para quem usa o produto e não '
            .'em detalhes de código (nomes de arquivos, classes ou funções só quando não houver outra forma de explicar). '
            .'No início de cada linha que descreve exclusivamente uma mudança percebida no aplicativo do escritório ou no portal do cliente, escreva "[App] ". '
            .'Essas linhas serão notícias públicas no login. Escreva cada parágrafo em uma linha. Separe em outras linhas, sem marca, tudo sobre '
            .'Super Admin, operação, infraestrutura, site externo e trabalho interno. Se a versão for apenas interna, não use a marca. Baseie-se nas '
            .'alterações fornecidas; não invente funcionalidades. Responda somente com o texto pedido, sem título, introdução, comentários ou Markdown.';

        return $kind === 'notes'
            ? $common.' Tarefa: escrever as "Notas da revisão": um resumo da versão em 1 a 3 parágrafos curtos (no máximo 800 caracteres no total) '
                .'cobrindo o objetivo da versão, o impacto para os usuários e observações relevantes (migrações, configurações novas, cuidados na publicação).'
            : $common.' Tarefa: listar as "Alterações realizadas": uma alteração por linha, sem marcadores, numeração ou linhas em branco, cada uma '
                .'com uma frase curta começando por verbo ou substantivo (ex.: "Correção do alinhamento do ícone de busca"). Agrupe mudanças pequenas '
                .'relacionadas na mesma linha, ordene da mais relevante para a menos relevante e use no máximo 25 linhas. Essas linhas vão para o CHANGELOG.md.';
    }

    /**
     * @param  array<string, mixed>  $input
     * @param  array{since: string|null, log: string, files: string, diff: string, truncated: bool}  $context
     */
    protected function prompt(string $kind, array $input, array $context): string
    {
        $attr = static fn ($v) => htmlspecialchars((string) $v, ENT_QUOTES);
        $parts = [
            '<versao atual="'.$attr($input['current'] ?? '').'" nova="'.$attr($input['version'] ?? '').'" />',
            '<ultima_versao_publicada>'.($context['since'] ?? 'nenhuma registrada; considere o histórico recente').'</ultima_versao_publicada>',
            "<commits>\n".($context['log'] ?: '(nenhum commit novo)')."\n</commits>",
            "<arquivos_alterados>\n".($context['files'] ?: '(nenhum)')."\n</arquivos_alterados>",
            '<diff'.($context['truncated'] ? ' truncado="sim"' : '').">\n".$context['diff']."\n</diff>",
        ];
        // O outro campo, se já preenchido, ajuda a manter os dois textos coerentes.
        if ($kind === 'notes' && trim((string) ($input['changes'] ?? '')) !== '') {
            $parts[] = "<alteracoes_ja_listadas>\n".trim((string) $input['changes'])."\n</alteracoes_ja_listadas>";
        }
        if ($kind === 'changes' && trim((string) ($input['notes'] ?? '')) !== '') {
            $parts[] = "<notas_ja_escritas>\n".trim((string) $input['notes'])."\n</notas_ja_escritas>";
        }
        $parts[] = $kind === 'notes' ? 'Escreva as Notas da revisão desta versão.' : 'Liste as Alterações realizadas nesta versão.';

        return implode("\n\n", $parts);
    }

    protected function cleanList(string $text): string
    {
        $lines = array_filter(array_map(static fn ($l) => trim((string) preg_replace('/^\s*(?:[-*•]|\d+[.)])\s*/u', '', $l)), preg_split('/\R/', $text) ?: []));

        return implode("\n", array_slice(array_values($lines), 0, 40));
    }
}
