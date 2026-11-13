<?php

namespace Tests\Feature\Support;

use Closure;
use RuntimeException;
use Throwable;

/**
 * Modelo roteirizado, sem rede: cada chamada consome o próximo passo do roteiro (resposta, exceção ou função que recebe
 * os parâmetros e devolve um dos dois) e guarda os parâmetros enviados.
 */
trait ScriptsModel
{
    /** @var list<array<string, mixed>|Throwable|Closure> */
    public static array $script = [];

    /** @var list<array<string, mixed>> */
    public static array $params = [];

    public const USAGE = ['input' => 1200, 'output' => 300, 'cacheRead' => 20000, 'cacheWrite' => 0];

    public static function reset(): void
    {
        self::$script = [];
        self::$params = [];
    }

    /** @param  array<string, mixed>  $input */
    public static function tool(string $name, array $input = [], array $usage = []): array
    {
        return self::toolCalls([[$name, $input]], $usage);
    }

    /** @param  list<array{0: string, 1: array<string, mixed>}>  $calls */
    public static function toolCalls(array $calls, array $usage = []): array
    {
        $blocks = [];
        foreach ($calls as [$name, $input]) {
            $blocks[] = ['id' => 'toolu_'.bin2hex(random_bytes(6)), 'name' => $name, 'input' => $input];
        }

        return ['content' => array_map(static fn ($b) => ['type' => 'tool_use'] + $b, $blocks), 'stop' => 'tool_use', 'tools' => $blocks, 'text' => '', 'usage' => $usage + self::USAGE];
    }

    public static function text(string $text, array $usage = []): array
    {
        return ['content' => [['type' => 'text', 'text' => $text]], 'stop' => 'end_turn', 'tools' => [], 'text' => $text, 'usage' => $usage + self::USAGE];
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
