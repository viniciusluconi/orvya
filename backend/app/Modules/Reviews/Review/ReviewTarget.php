<?php

namespace App\Modules\Reviews\Review;

/**
 * O que uma revisão revisa: um módulo do Orvya, o design system (tipo "design") ou uma integração externa (chave
 * "integration.<chave>"), com o escopo do prompt, os pontos de partida e o arquivo do registro de integridade. A
 * execução é a mesma para os três tipos; muda só o que se pede à IA.
 */
final class ReviewTarget
{
    public const INTEGRATION_PREFIX = 'integration.';

    /**
     * @param  list<string>  $paths  pastas e arquivos de partida, relativos à raiz do repositório
     * @param  list<string>  $terms  termos buscados no código para listar os pontos de entrada
     */
    public function __construct(
        public readonly string $key,
        public readonly string $name,
        public readonly string $kind,
        public readonly string $scope,
        public readonly string $docPath,
        public readonly ?string $moduleDoc,
        public readonly array $paths,
        public readonly array $terms,
        public readonly string $guidance = '',
    ) {}

    public function isIntegration(): bool
    {
        return $this->kind === 'integration';
    }

    /** A interface inteira (aplicativo, Super Admin e telas públicas), sem um módulo dono. */
    public function isDesign(): bool
    {
        return $this->kind === 'design';
    }

    /** "o módulo" / "a integração" / "o design system", para os textos. */
    public function noun(): string
    {
        return match ($this->kind) {
            'integration' => 'a integração',
            'design' => 'o design system',
            default => 'o módulo',
        };
    }

    /** "íntegro" / "íntegra". */
    public function integro(): string
    {
        return $this->isIntegration() ? 'íntegra' : 'íntegro';
    }
}
