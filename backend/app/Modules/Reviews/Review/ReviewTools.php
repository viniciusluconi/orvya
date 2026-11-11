<?php

namespace App\Modules\Reviews\Review;

use App\Core\Database\Db;
use App\Models\ModuleReview;
use Illuminate\Support\Carbon;
use RuntimeException;
use Throwable;

/**
 * Ferramentas da revisão e as regras de conclusão, compartilhadas pelos dois caminhos: o laço próprio na API da
 * Anthropic ({@see ReviewAgent}) e o servidor MCP usado pelo Claude Code ({@see ReviewMcpServer}).
 *
 * Não há terminal, git de escrita nem comando livre: só leitura, busca e edição de arquivos dentro do repositório
 * ({@see ReviewWorkspace}), o diff da própria revisão e as verificações por nome fixo ({@see CheckRunner}).
 *
 * "finish" com "integro" só é aceito com o registro de integridade alterado nesta revisão e todas as verificações
 * obrigatórias aprovadas no código resultante; falha, cancelamento ou verificação não executada não contam como
 * sucesso. "nao_integro" é recusado algumas vezes (a IA deve continuar).
 *
 * No modo Claude Code o processo da revisão e o servidor MCP gravam a mesma revisão: o log é acrescentado direto no
 * banco e a conclusão vale só para o primeiro que concluir.
 */
class ReviewTools
{
    public const LOG_MAX = 300_000;

    public const NAO_INTEGRO_RETRIES = 2;

    /** Uso de tokens gravado na revisão; null quando outro processo cuida dele (servidor MCP). */
    public ?array $usage = null;

    /** @var array<string, array{ok: bool, output: string, seconds: int}> */
    protected array $lastChecks = [];

    protected int $naoIntegroRefusals = 0;

    protected Carbon $deadline;

    public function __construct(protected ModuleReview $review, protected ReviewTarget $target, protected ReviewWorkspace $workspace, protected CheckRunner $checks)
    {
        $start = $review->startedAt ?? now();
        $this->deadline = Carbon::instance($start)->addMinutes((int) config('reviews.max_minutes', 150));
    }

    public function deadline(): Carbon
    {
        return $this->deadline;
    }

    /**
     * Ferramentas oferecidas à IA, num formato neutro (cada caminho adapta ao seu).
     *
     * @return list<array{name: string, description: string, schema: array<string, mixed>}>
     */
    public function definitions(): array
    {
        $tool = fn (string $name, string $description, array $props, array $required) => [
            'name' => $name,
            'description' => $description,
            'schema' => ['type' => 'object', 'properties' => $props, 'required' => $required, 'additionalProperties' => false],
        ];
        $path = ['type' => 'string', 'description' => 'Caminho relativo à raiz do repositório (ex.: backend/app/Modules/Matters/MattersService.php).'];
        $checks = implode('; ', array_map(fn ($k, $v) => "{$k} = {$v}", array_keys(CheckRunner::CHECKS), CheckRunner::CHECKS));

        return [
            $tool('list_files', 'Lista arquivos do repositório (versionados e novos não ignorados) sob um caminho, com filtro opcional por padrão glob (ex.: "*.tsx").', ['path' => $path, 'pattern' => ['type' => 'string']], []),
            $tool('read_file', 'Lê um arquivo com números de linha (até '.ReviewWorkspace::MAX_READ_LINES.' linhas por chamada; use offset e limit em arquivos grandes).', ['path' => $path, 'offset' => ['type' => 'integer', 'description' => 'Primeira linha (1 = início).'], 'limit' => ['type' => 'integer']], ['path']),
            $tool('search', 'Busca por expressão regular (git grep -E) no repositório. Devolve arquivo:linha:conteúdo.', ['pattern' => ['type' => 'string'], 'path' => $path, 'glob' => ['type' => 'string', 'description' => 'Filtro de arquivos, ex.: "*.php".']], ['pattern']),
            $tool('write_file', 'Cria ou substitui um arquivo inteiro. Para mudanças pontuais prefira edit_file.', ['path' => $path, 'content' => ['type' => 'string']], ['path', 'content']),
            $tool('edit_file', 'Substitui um trecho exato de um arquivo. old_string deve existir uma única vez (ou use replace_all).', ['path' => $path, 'old_string' => ['type' => 'string'], 'new_string' => ['type' => 'string'], 'replace_all' => ['type' => 'boolean']], ['path', 'old_string', 'new_string']),
            $tool('delete_file', 'Remove um arquivo do repositório.', ['path' => $path], ['path']),
            $tool('review_diff', 'Mostra o diff das alterações feitas NESTA revisão (todas, ou só de um arquivo).', ['path' => $path], []),
            $tool('run_check', "Roda uma verificação do projeto (em contêiner próprio, com banco e serviços de teste) e devolve PASSOU/FALHOU com a saída. Opções: {$checks}.", ['check' => ['type' => 'string', 'enum' => array_keys(CheckRunner::CHECKS)], 'filter' => ['type' => 'string', 'description' => 'Só para backend-tests: filtro do PHPUnit (--filter), ex.: MattersTest.']], ['check']),
            $tool('finish', 'Conclui a revisão. Com status "integro", o sistema confere o registro de integridade e roda todas as verificações obrigatórias antes de aceitar.', [
                'status' => ['type' => 'string', 'enum' => ['integro', 'nao_integro']],
                'summary' => ['type' => 'string', 'description' => 'Resumo final para o painel: o que foi verificado, o que foi corrigido e o status.'],
                'findings' => ['type' => 'array', 'items' => ['type' => 'object', 'properties' => [
                    'title' => ['type' => 'string'],
                    'severity' => ['type' => 'string', 'enum' => ['alta', 'media', 'baixa']],
                    'file' => ['type' => 'string'],
                    'fixed' => ['type' => 'boolean'],
                    'detail' => ['type' => 'string'],
                ], 'required' => ['title', 'severity', 'fixed'], 'additionalProperties' => false]],
            ], ['status', 'summary', 'findings']),
        ];
    }

    /**
     * Executa uma ferramenta.
     *
     * @return array{0: string, 1: bool, 2: bool} [conteúdo, é erro, revisão concluída]
     */
    public function dispatch(string $name, mixed $input, bool $truncated = false): array
    {
        try {
            if ($truncated || ! is_array($input)) {
                throw new RuntimeException('Entrada da ferramenta incompleta (resposta cortada). Repita a chamada com conteúdo menor.');
            }
            $str = function (string $key, bool $required = true) use ($input): ?string {
                $v = $input[$key] ?? null;
                if ($v === null && ! $required) {
                    return null;
                }
                if (! is_string($v) || ($required && $v === '' && $key !== 'new_string' && $key !== 'content')) {
                    throw new RuntimeException("Parâmetro \"{$key}\" ausente ou inválido.");
                }

                return $v;
            };
            $int = fn (string $key) => isset($input[$key]) && is_numeric($input[$key]) ? (int) $input[$key] : null;

            $this->log('→ '.$name.' '.mb_strimwidth($this->describe($name, $input), 0, 200, '…'));
            $out = match ($name) {
                'list_files' => $this->workspace->listFiles($str('path', false) ?? '', $str('pattern', false)),
                'read_file' => $this->workspace->read((string) $str('path'), $int('offset') ?? 1, $int('limit')),
                'search' => $this->workspace->search((string) $str('pattern'), $str('path', false) ?? '', $str('glob', false)),
                'write_file' => $this->changed($this->workspace->write((string) $str('path'), (string) $str('content'))),
                'edit_file' => $this->changed($this->workspace->edit((string) $str('path'), (string) $str('old_string'), (string) $str('new_string'), (bool) ($input['replace_all'] ?? false))),
                'delete_file' => $this->changed($this->workspace->delete((string) $str('path'))),
                'review_diff' => $this->workspace->diff($str('path', false)),
                'run_check' => $this->runCheck((string) $str('check'), $str('filter', false)),
                'finish' => $this->tryFinish($input),
                default => throw new RuntimeException("Ferramenta desconhecida: {$name}"),
            };
            if ($name === 'finish') {
                return [$out['message'], ! $out['done'], $out['done']];
            }

            return [$out, false, false];
        } catch (Throwable $e) {
            $this->log('  ✗ '.mb_strimwidth($e->getMessage(), 0, 300, '…'));

            return ['Erro: '.$e->getMessage(), true, false];
        }
    }

    /** Depois de cada alteração, a lista de arquivos alterados (com o diff) vai para o painel. */
    protected function changed(string $message): string
    {
        $this->saveChanges();

        return $message;
    }

    public function saveChanges(): void
    {
        ModuleReview::admin()->whereKey($this->review->getKey())->update(['changedFiles' => json_encode($this->workspace->changeSummary(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE)]);
    }

    /** Motivo para parar uma verificação em andamento (cancelamento pedido ou prazo), ou null. */
    public function stopReason(): ?string
    {
        if (now()->greaterThan($this->deadline)) {
            return 'tempo máximo da revisão atingido';
        }
        $cancel = ModuleReview::admin()->whereKey($this->review->getKey())->value('cancelRequested');

        return $cancel ? 'revisão cancelada' : null;
    }

    protected function runCheck(string $check, ?string $filter): string
    {
        if (! isset(CheckRunner::CHECKS[$check])) {
            throw new RuntimeException('Verificação desconhecida. Use: '.implode(', ', array_keys(CheckRunner::CHECKS)));
        }
        $this->heartbeat();
        $r = $this->checks->run($check, $filter, fn () => $this->heartbeat(), fn () => $this->stopReason());
        $this->log('  '.($r['ok'] ? '✓' : '✗').' '.CheckRunner::CHECKS[$check].($filter ? " (filtro {$filter})" : '')." · {$r['seconds']} s");

        return ($r['ok'] ? 'PASSOU' : 'FALHOU')."\n".$r['output'];
    }

    /**
     * @param  array<string, mixed>  $input
     * @return array{done: bool, message: string}
     */
    protected function tryFinish(array $input): array
    {
        $status = $input['status'] ?? null;
        $summary = trim((string) ($input['summary'] ?? ''));
        $findings = array_values(array_filter((array) ($input['findings'] ?? []), 'is_array'));
        if (! in_array($status, ['integro', 'nao_integro'], true) || $summary === '') {
            throw new RuntimeException('Informe status ("integro" ou "nao_integro") e summary.');
        }

        if ($status === 'nao_integro') {
            if ($this->naoIntegroRefusals < self::NAO_INTEGRO_RETRIES) {
                $this->naoIntegroRefusals++;
                $this->log('Conclusão "não íntegro" recusada: a IA deve continuar a busca.');

                return ['done' => false, 'message' => 'Conclusão "nao_integro" não aceita: a revisão deve continuar até '.$this->target->noun().' ficar '.$this->target->integro().'. Investigue a causa raiz do que falta, corrija e chame finish de novo. (Se for realmente impossível corrigir dentro do código, explique o motivo concreto no summary na próxima tentativa.)'];
            }

            return $this->concluded($this->finish('NAO_INTEGRO', $summary, $findings), 'Revisão encerrada como não íntegra.');
        }

        $doc = $this->docPath();
        $this->workspace->reload();
        if (! in_array($doc, $this->workspace->changedFiles(), true) || ! is_file($this->workspace->root().'/'.$doc)) {
            $this->log('Conclusão "íntegro" recusada: falta o registro de integridade.');

            return ['done' => false, 'message' => "Registro de integridade ausente: atualize {$doc} nesta revisão (data, achados, correções, verificações executadas e status) e chame finish de novo."];
        }

        $this->log('Validação final: rodando todas as verificações obrigatórias…');
        $this->heartbeat();
        $this->lastChecks = $this->checks->all(
            fn () => $this->heartbeat(),
            fn () => $this->stopReason(),
            fn (string $check, array $r) => $this->log('  '.($r['ok'] ? '✓' : '✗').' '.CheckRunner::CHECKS[$check]." · {$r['seconds']} s"),
        );
        if (($why = $this->stopReason()) !== null) {
            $this->log("Validação final interrompida: {$why}.");

            return ['done' => false, 'message' => "A validação final foi interrompida ({$why}). Não chame mais ferramentas."];
        }
        $problems = [];
        foreach (array_keys(CheckRunner::CHECKS) as $check) {
            $r = $this->lastChecks[$check] ?? null;
            if (! $r || ! $r['ok']) {
                $problems[] = CheckRunner::CHECKS[$check].' FALHOU'.($r ? ":\n".mb_substr($r['output'], -6000) : ' (não executada).');
            }
        }
        if ($problems) {
            $this->log('Conclusão "íntegro" recusada: '.count($problems).' pendência(s); a IA continua.');

            return ['done' => false, 'message' => "Ainda não está {$this->target->integro()}. Corrija e chame finish de novo:\n\n".implode("\n\n", $problems)];
        }

        return $this->concluded($this->finish('INTEGRO', $summary, $findings), 'Revisão concluída: '.$this->target->noun().' está '.$this->target->integro().'.');
    }

    /** @return array{done: bool, message: string} */
    protected function concluded(bool $recorded, string $message): array
    {
        return ['done' => true, 'message' => $recorded ? $message : 'A revisão já tinha sido encerrada (cancelada ou por tempo); esta conclusão não foi registrada.'];
    }

    /**
     * Grava a conclusão. Só o primeiro a concluir grava (o servidor MCP e o processo da revisão podem tentar ao mesmo
     * tempo, por exemplo num cancelamento durante a validação final).
     *
     * @param  list<array<string, mixed>>  $findings
     */
    public function finish(string $status, string $summary, array $findings = []): bool
    {
        $now = now();
        $won = ModuleReview::admin()->whereKey($this->review->getKey())->whereNull('finishedAt')->update(['finishedAt' => $now]);
        if (! $won) {
            return false;
        }
        $this->workspace->reload();
        $fields = [
            'status' => $status,
            'summary' => mb_substr($summary, 0, 8000),
            'findings' => json_encode(array_map(fn ($f) => [
                'title' => mb_substr((string) ($f['title'] ?? ''), 0, 300),
                'severity' => in_array($f['severity'] ?? null, ['alta', 'media', 'baixa'], true) ? $f['severity'] : 'media',
                'file' => isset($f['file']) ? mb_substr((string) $f['file'], 0, 300) : null,
                'fixed' => (bool) ($f['fixed'] ?? false),
                'detail' => mb_substr((string) ($f['detail'] ?? ''), 0, 2000),
            ], $findings), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE),
            'changedFiles' => json_encode($this->workspace->changeSummary(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE),
            'checks' => json_encode(array_map(fn ($r) => ['ok' => $r['ok'], 'seconds' => $r['seconds'], 'output' => mb_substr($r['output'], -4000)], $this->lastChecks), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE),
            'heartbeatAt' => $now,
        ];
        if ($this->usage !== null) {
            $fields['usage'] = json_encode($this->usage);
        }
        ModuleReview::admin()->whereKey($this->review->getKey())->update($fields);
        $this->review->refresh();
        $this->log('Concluída: '.(ModuleReviewService::STATUS_LABEL[$status] ?? $status).'.');

        return true;
    }

    /** Acrescenta ao log direto no banco (sem ler antes) e renova o sinal de vida. */
    public function log(string $line): void
    {
        self::appendLog($this->review->getKey(), $line);
        if ($this->usage !== null) {
            ModuleReview::admin()->whereKey($this->review->getKey())->update(['usage' => json_encode($this->usage)]);
        }
    }

    public static function appendLog(string $id, string $line): void
    {
        $entry = '['.now()->setTimezone('America/Sao_Paulo')->format('H:i:s').'] '.str_replace("\0", '', $line)."\n";
        $db = Db::admin();
        $db->update('UPDATE "ModuleReview" SET "log" = COALESCE("log", \'\') || ?, "heartbeatAt" = ?, "updatedAt" = ? WHERE "id" = ?', [$entry, now(), now(), $id]);
        // Mantém só o fim do log (com folga, para não reescrever a cada linha).
        $db->update('UPDATE "ModuleReview" SET "log" = RIGHT("log", ?) WHERE "id" = ? AND length("log") > ?', [self::LOG_MAX, $id, self::LOG_MAX + 50_000]);
    }

    public function heartbeat(): void
    {
        ModuleReview::admin()->whereKey($this->review->getKey())->update(['heartbeatAt' => now()]);
    }

    public function docPath(): string
    {
        return $this->target->docPath;
    }

    /** @param  array<string, mixed>  $input */
    protected function describe(string $name, array $input): string
    {
        return match ($name) {
            'run_check' => ($input['check'] ?? '').(isset($input['filter']) ? ' '.$input['filter'] : ''),
            'search' => ($input['pattern'] ?? '').(isset($input['path']) ? ' em '.$input['path'] : ''),
            'finish' => (string) ($input['status'] ?? ''),
            default => (string) ($input['path'] ?? ''),
        };
    }
}
