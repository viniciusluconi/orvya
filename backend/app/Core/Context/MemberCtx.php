<?php

namespace App\Core\Context;

/** Vínculo do usuário com o escritório, usado pelas regras de permissão. */
final class MemberCtx
{
    /** @param list<string> $teamIds */
    public function __construct(
        public string $userId,
        public string $profile,
        public bool $isAdmin,
        public bool $canAccessFinancial,
        public bool $canAccessHonoraries,
        public array $teamIds = [],
    ) {}

    /** Monta a partir de um registro de vínculo (Membership ou array equivalente). */
    public static function from(array|object $m, ?array $teamIds = null): self
    {
        return new self(
            (string) data_get($m, 'userId'),
            (string) data_get($m, 'profile'),
            (bool) data_get($m, 'isAdmin'),
            (bool) data_get($m, 'canAccessFinancial'),
            (bool) data_get($m, 'canAccessHonoraries'),
            $teamIds ?? (array) (data_get($m, 'teamIds') ?? []),
        );
    }
}
