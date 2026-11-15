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
 * ({@see ReviewWorkspace}), o diff da própria revisão, as verificações por nome fixo e a correção automática do estilo
 * do backend ({@see CheckRunner}).
 *
 * A IA não encerra a revisão como "não íntegra": "finish" só aceita "integro", e só com o registro de integridade
 * alterado nesta revisão e todas as verificações obrigatórias aprovadas numa única cópia do código, que não pode ter
 * mudado fora da revisão durante a validação. Antes de validar, o Pint ajusta o estilo do backend (inclusive em
 * arquivos que a IA não edita). Falha, cancelamento ou verificação não executada não contam como sucesso; falha de
 * infraestrutura das verificações (que a IA não corrige) encerra a revisão como erro. Quem encerra sem "íntegro" é
 * só o sistema: cancelamento, prazo ou o limite de sessões ({@see ReviewAgent}).
 *
 * No modo Claude Code o processo da revisão e o servidor MCP gravam a mesma revisão: o log é acrescentado direto no
 * banco e a conclusão vale só para o primeiro que concluir.
 */
class ReviewTools
{
    public const LOG_MAX = 300_000;

    /** Uso de tokens gravado na revisão; null quando outro processo cuida dele (servidor MCP). */
    public ?array $usage = null;

    /** @var array<string, array{ok: bool, output: string, seconds: int, infra?: bool}> */
    protected array $lastChecks = [];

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
            // Sem parâmetros, "properties" precisa sair como objeto ({}) no JSON.
            'schema' => ['type' => 'object', 'properties' => $props ?: new \stdClass, 'required' => $required, 'additionalProperties' => false],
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
            $tool('fix_style', 'Aplica em todo o backend as correções de estilo do Pint (as mesmas regras de backend-style), inclusive em migrations existentes e em arquivos somente leitura: o Pint só muda formatação. Devolve os arquivos ajustados. Use quando backend-style falhar.', [], []),
            $tool('finish', 'Conclui a revisão como íntegra. O sistema confere o registro de integridade, ajusta o estilo do backend com o Pint e roda todas as verificações obrigatórias numa única cópia do código antes de aceitar; se algo falhar, devolve as falhas e a revisão continua. Não existe conclusão "não íntegro".', [
                'status' => ['type' => 'string', 'enum' => ['integro']],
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
                'fix_style' => $this->changed($this->fixStyle()),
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
        if (! $r['ok'] && ! empty($r['infra'])) {
            return "FALHOU por um problema de infraestrutura das verificações, não do código (a revisão não corrige isso; siga com o restante):\n".$r['output'];
        }
        // Passou de novo (completa) depois de falhar na validação final: o finish volta a validar mesmo sem mudança no
        // código (falha passageira, como um teste instável ou uma edição paralela que já terminou).
        $last = $r['ok'] && trim((string) $filter) === '' ? $this->workspace->state('validation') : null;
        if (is_array($last) && in_array($check, (array) ($last['failed'] ?? []), true)) {
            $last['failed'] = array_values(array_diff((array) $last['failed'], [$check]));
            $this->workspace->saveState('validation', $last);
        }

        return ($r['ok'] ? 'PASSOU' : 'FALHOU')."\n".$r['output'];
    }

    /** Ferramenta fix_style: o Pint ajusta o estilo do backend inteiro, inclusive arquivos que a IA não edita. */
    protected function fixStyle(): string
    {
        $this->heartbeat();
        $r = $this->checks->fixStyle(fn () => $this->heartbeat(), fn () => $this->stopReason());
        if (! $r['ok']) {
            $this->log("  ✗ Correção de estilo (Pint) · {$r['seconds']} s");

            return 'FALHOU'.(! empty($r['infra']) ? ' por um problema de infraestrutura das verificações, não do código' : '')."\n".$r['output'];
        }
        [$applied, $stale] = $this->applyStyle($r['files']);
        $this->log('  ✓ Correção de estilo (Pint): '.count($applied)." arquivo(s) ajustado(s) · {$r['seconds']} s");

        return ($applied ? 'Estilo ajustado pelo Pint em '.count($applied)." arquivo(s):\n- ".implode("\n- ", $applied) : 'Nenhum arquivo do backend precisava de ajuste de estilo.')
            .($stale ? "\nNão aplicado porque o arquivo mudou durante a correção (rode fix_style de novo):\n- ".implode("\n- ", $stale) : '');
    }

    /**
     * @param  array<string, array{before: string, content: string}>  $files
     * @return array{0: list<string>, 1: list<string>} [ajustados, não aplicados por terem mudado desde o pedido]
     */
    protected function applyStyle(array $files): array
    {
        $applied = [];
        $stale = [];
        foreach ($files as $path => $f) {
            try {
                $outcome = $this->workspace->formatted($path, $f['before'], $f['content']);
            } catch (Throwable $e) {
                $this->log('  ✗ '.mb_strimwidth($e->getMessage(), 0, 300, '…'));
                $outcome = 'stale';
            }
            if ($outcome === 'applied') {
                $applied[] = $path;
            } elseif ($outcome === 'stale') {
                $stale[] = $path;
            }
        }
        $this->saveChanges();

        return [$applied, $stale];
    }

    /** Antes da validação final: o Pint ajusta o estilo (se a correção não rodar, a validação segue e mostra a falha). */
    protected function autoStyle(): void
    {
        $r = $this->checks->fixStyle(fn () => $this->heartbeat(), fn () => $this->stopReason());
        if (! $r['ok']) {
            $this->log('  Estilo do backend: a correção automática não rodou ('.mb_strimwidth(trim(preg_replace('/\s+/', ' ', $r['output']) ?? ''), 0, 200, '…').').');

            return;
        }
        [$applied, $stale] = $this->applyStyle($r['files']);
        if ($applied || $stale) {
            $this->log('  Estilo do backend ajustado pelo Pint: '.($applied ? implode(', ', $applied) : 'nenhum arquivo').($stale ? '; não aplicado (arquivo mudou durante a correção): '.implode(', ', $stale) : '').'.');
        }
    }

    /** Resposta a qualquer tentativa de encerrar sem "íntegro". */
    protected function keepGoing(): string
    {
        $noun = $this->target->noun();

        return "A revisão não termina como \"não íntegro\": ela continua até {$noun} ficar {$this->target->integro()}. Investigue a causa raiz do que falta e corrija. "
            .'Estilo do backend sai com fix_style, inclusive em migrations existentes e arquivos somente leitura. Se um arquivo somente leitura falhar por causa das suas alterações, ajuste as alterações. '
            .'Se uma falha vier de alteração feita fora desta revisão (outra pessoa ou sessão editando o repositório), rode a verificação de novo. '
            .'Quando tudo estiver certo, chame finish com status "integro".';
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
        if ($status !== 'integro') {
            $this->log('Conclusão "'.mb_strimwidth(is_scalar($status) ? (string) $status : '?', 0, 40, '…').'" recusada: a revisão só termina íntegra; a IA continua.');

            return ['done' => false, 'message' => $this->keepGoing()];
        }
        if ($summary === '') {
            throw new RuntimeException('Informe status "integro" e summary.');
        }

        $doc = $this->docPath();
        $this->workspace->reload();
        if (! in_array($doc, $this->workspace->changedFiles(), true) || ! is_file($this->workspace->root().'/'.$doc)) {
            $this->log('Conclusão "íntegro" recusada: falta o registro de integridade.');

            return ['done' => false, 'message' => "Registro de integridade ausente: atualize {$doc} nesta revisão (data, achados, correções, verificações executadas e status) e chame finish de novo."];
        }

        $this->log('Validação final: ajustando o estilo do backend e rodando todas as verificações obrigatórias numa cópia única do código…');
        $this->heartbeat();
        $this->autoStyle();
        if (($why = $this->stopReason()) !== null) {
            $this->log("Validação final interrompida: {$why}.");

            return ['done' => false, 'message' => "A validação final foi interrompida ({$why}). Não chame mais ferramentas."];
        }
        $before = $this->workspace->fingerprint();
        $last = $this->workspace->state('validation');
        if (is_array($last) && ($last['code'] ?? null) === self::code($before) && ! empty($last['failed'])) {
            $this->log('Conclusão "íntegro" recusada: nada mudou desde a última validação final, que falhou.');

            return ['done' => false, 'message' => 'Nada mudou no código desde a última validação final, que falhou em: '.implode(', ', (array) $last['failed']).'. Corrija essas falhas (run_check mostra os detalhes) e chame finish de novo.'];
        }

        $this->lastChecks = $this->checks->all(
            fn () => $this->heartbeat(),
            fn () => $this->stopReason(),
            fn (string $check, array $r) => $this->log('  '.($r['ok'] ? '✓' : '✗').' '.CheckRunner::CHECKS[$check]." · {$r['seconds']} s"),
        );
        if (($why = $this->stopReason()) !== null) {
            $this->log("Validação final interrompida: {$why}.");

            return ['done' => false, 'message' => "A validação final foi interrompida ({$why}). Não chame mais ferramentas."];
        }
        $this->saveChecks();

        $infra = array_filter($this->lastChecks, fn (array $r) => ! $r['ok'] && ! empty($r['infra']));
        if ($infra) {
            $check = (string) array_key_first($infra);
            $this->log('Validação final impossível: falha de infraestrutura nas verificações ('.$check.').');
            $recorded = $this->finish('ERROR', 'As verificações não puderam rodar por um problema de infraestrutura, que a revisão não corrige ('.CheckRunner::CHECKS[$check].'): '
                .mb_strimwidth(trim($infra[$check]['output']), 0, 1500, '…').' As alterações feitas até aqui continuam no código local; depois de resolver, uma nova revisão continua de onde esta parou.', $findings);

            return $this->concluded($recorded, 'Revisão encerrada: as verificações estão indisponíveis (infraestrutura). Não chame mais ferramentas.');
        }

        $after = $this->workspace->fingerprint();
        $moved = ReviewWorkspace::differences($before, $after);
        $failed = [];
        $problems = [];
        $outputs = '';
        foreach (array_keys(CheckRunner::CHECKS) as $check) {
            $r = $this->lastChecks[$check] ?? null;
            if (! $r || ! $r['ok']) {
                $failed[] = $check;
                $problems[] = CheckRunner::CHECKS[$check].' FALHOU'.($r ? ":\n".mb_substr($r['output'], -6000) : ' (não executada).');
                $outputs .= "\n".($r['output'] ?? '');
            }
        }
        if ($problems) {
            $this->workspace->saveState('validation', ['code' => self::code($before), 'failed' => $failed, 'at' => now()->toIso8601String()]);
            $hints = [];
            if ($locked = $this->workspace->protectedMentioned($outputs, $after)) {
                $hints[] = 'As falhas citam arquivos que esta revisão não altera: '.implode(', ', array_slice($locked, 0, 20)).'. Se vierem das suas alterações, ajuste as alterações; estilo do backend sai com fix_style.';
            }
            $foreign = array_values(array_diff($this->workspace->foreignChanges(), $moved));
            if ($foreign) {
                $hints[] = 'Arquivos alterados fora desta revisão desde o início dela (outra pessoa ou sessão editando o repositório): '.implode(', ', array_slice($foreign, 0, 30)).'. Se a falha vier deles, rode a verificação de novo mais tarde (podem estar em edição); se continuar, corrija como qualquer outra falha.';
            }
            if ($moved) {
                $hints[] = 'Durante a validação, estes arquivos mudaram fora da revisão: '.implode(', ', array_slice($moved, 0, 30)).'.';
            }
            $this->log('Conclusão "íntegro" recusada: '.count($problems).' pendência(s) ('.implode(', ', $failed).'); a IA continua.');

            return ['done' => false, 'message' => "Ainda não está {$this->target->integro()}. Corrija e chame finish de novo:\n\n".implode("\n\n", $problems).($hints ? "\n\n".implode("\n\n", $hints) : '')];
        }
        if ($moved) {
            $this->log('Conclusão "íntegro" recusada: o código mudou fora da revisão durante a validação final.');

            return ['done' => false, 'message' => 'Todas as verificações passaram, mas o código mudou durante a validação final por alterações feitas fora desta revisão (outra pessoa ou sessão editando o repositório): '
                .implode(', ', array_slice($moved, 0, 30)).'. A validação não vale para o estado atual: confira se essas alterações afetam '.$this->target->noun().' e chame finish de novo.'];
        }
        $this->workspace->saveState('validation', null);

        return $this->concluded($this->finish('INTEGRO', $summary, $findings), 'Revisão concluída: '.$this->target->noun().' está '.$this->target->integro().'.');
    }

    /** @param  array<string, string>  $fingerprint */
    protected static function code(array $fingerprint): string
    {
        return sha1((string) json_encode($fingerprint));
    }

    /** Resultado da última validação final, no painel (também durante a revisão) e para a próxima sessão da IA. */
    protected function saveChecks(): void
    {
        ModuleReview::admin()->whereKey($this->review->getKey())->update(['checks' => $this->checksJson()]);
    }

    protected function checksJson(): string
    {
        return (string) json_encode(array_map(fn ($r) => ['ok' => $r['ok'], 'seconds' => $r['seconds'], 'output' => mb_substr($r['output'], -4000)], $this->lastChecks), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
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
            'heartbeatAt' => $now,
        ];
        // Sem validação final neste processo (sessão nova, encerramento pelo sistema), fica a última gravada.
        if ($this->lastChecks) {
            $fields['checks'] = $this->checksJson();
        }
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
