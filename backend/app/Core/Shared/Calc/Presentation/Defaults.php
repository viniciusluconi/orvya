<?php

namespace App\Core\Shared\Calc\Presentation;

/** Estado inicial do formulário (presentation/defaults.ts). */
final class Defaults
{
    /** Índice padrão do formulário. */
    public const DEFAULT_INDEX = 'IPCA_15';

    public const DEFAULT_ROWS = 1;

    /** Estado inicial do formulário: 1 linha vazia; `today` no fuso America/Sao_Paulo. @return array<string, mixed> */
    public static function defaultInput(string $today): array
    {
        $items = [];
        for ($i = 0; $i < self::DEFAULT_ROWS; $i++) {
            $items[] = ['seq' => $i + 1, 'date' => null, 'value' => null, 'interestFrom' => null, 'description' => '', 'kind' => 'DEBIT'];
        }

        return [
            'description' => '',
            'updateDate' => $today,
            'index' => self::DEFAULT_INDEX,
            'deflate' => false,
            'interest' => ['kind' => 'LEGAL_RATE_TEMA1368'],
            'penalty' => ['percent' => '0', 'onInterest' => false, 'onFutureInstallments' => false],
            'attorneyFee' => ['type' => 'PERCENT', 'value' => '0', 'onPenalty' => true],
            'article523' => 'NONE',
            'freeField' => null,
            'items' => $items,
        ];
    }
}
