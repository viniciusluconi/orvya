<?php

namespace App\Core\Jobs;

/** Dados do job em execução entregues ao handler. */
final class JobHandle
{
    /** @param array<string, mixed> $data */
    public function __construct(
        public readonly string $id,
        public readonly string $name,
        public readonly array $data,
        public readonly int $attemptsMade,
        public readonly int $maxAttempts,
    ) {}

    public function updateProgress(mixed $progress): void
    {
        app(JobsService::class)->updateProgress($this->id, $progress);
    }
}
