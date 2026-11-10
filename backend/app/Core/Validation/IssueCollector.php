<?php

namespace App\Core\Validation;

/** Equivalente ao `ctx` de superRefine/transform: acumula problemas encontrados pela regra. */
final class IssueCollector
{
    /** @var list<array<string, mixed>> */
    public array $issues = [];

    public function __construct(public mixed $value) {}

    /** @param string|array{message?: string, path?: list<string|int>, code?: string, continue?: bool, fatal?: bool} $issue */
    public function addIssue(string|array $issue): void
    {
        if (is_string($issue)) {
            $issue = ['message' => $issue];
        }
        $this->issues[] = [
            'code' => $issue['code'] ?? 'custom',
            'message' => $issue['message'] ?? 'Valor inválido',
            'path' => $issue['path'] ?? [],
            'input' => $this->value,
            'continue' => ($issue['fatal'] ?? false) ? false : ($issue['continue'] ?? true),
        ];
    }
}
