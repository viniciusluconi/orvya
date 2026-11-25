<?php

namespace Tests\Feature\AiAnalysis;

use App\Modules\AiAnalysis\AiAnalysisRunner;
use Closure;
use RuntimeException;
use Throwable;

/**
 * Executor da análise com o modelo roteirizado, sem rede: cada chamada consome o próximo passo do roteiro (resposta,
 * exceção ou função que recebe os parâmetros e devolve um dos dois) e guarda os parâmetros enviados.
 */
class ScriptedRunner extends AiAnalysisRunner
{
    /** @var list<array<string, mixed>|Throwable|Closure> */
    public static array $script = [];

    /** @var list<array<string, mixed>> */
    public static array $params = [];

    public const USAGE = ['input' => 3200, 'output' => 900, 'cacheRead' => 0, 'cacheWrite' => 1800];

    public static function reset(): void
    {
        self::$script = [];
        self::$params = [];
    }

    /** Resposta em JSON (tarefas com saída estruturada). @param  array<string, mixed>  $data */
    public static function json(array $data, array $usage = []): array
    {
        $text = (string) json_encode($data, JSON_UNESCAPED_UNICODE);

        return ['blocks' => [['text' => $text, 'citations' => []]], 'text' => $text, 'stop' => 'end_turn', 'content' => [], 'usage' => $usage + self::USAGE];
    }

    /** Resposta em blocos de texto com citações (leitura de documento). @param  list<array{text: string, citations?: list<array<string, mixed>>}>  $blocks */
    public static function blocks(array $blocks, array $usage = [], string $stop = 'end_turn'): array
    {
        $blocks = array_map(static fn (array $b) => ['text' => $b['text'], 'citations' => $b['citations'] ?? []], $blocks);

        return ['blocks' => $blocks, 'text' => trim(implode('', array_column($blocks, 'text'))), 'stop' => $stop, 'content' => [['type' => 'text', 'text' => 'parcial']], 'usage' => $usage + self::USAGE];
    }

    protected function callModel(array $params): array
    {
        self::$params[] = $params;
        $step = array_shift(self::$script);
        if ($step === null) {
            throw new RuntimeException('O roteiro do modelo acabou.');
        }
        if ($step instanceof Closure) {
            $step = $step($params);
        }
        if ($step instanceof Throwable) {
            throw $step;
        }

        return $step;
    }
}
