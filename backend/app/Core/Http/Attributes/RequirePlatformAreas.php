<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Exige todas as áreas informadas, além da permissão do papel. Sem argumentos: área comum. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class RequirePlatformAreas
{
    /** @var list<string> */
    public array $areas;

    public function __construct(string ...$areas)
    {
        $this->areas = array_values($areas);
    }
}
