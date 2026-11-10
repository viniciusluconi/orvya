<?php

namespace App\Modules\Calculations;

use App\Core\Support\Js;

/** Cache em memória com limite de itens e validade (lru.ts). As chaves são textos não numéricos. */
final class LruCache
{
    /** @var array<string, array{value: mixed, expiresAt: int}> */
    private array $entries = [];

    public function __construct(private readonly int $max, private readonly int $ttlMs) {}

    /** Valor ainda válido (o item passa a ser o mais recente) ou null. */
    public function get(string $key): mixed
    {
        $entry = $this->entries[$key] ?? null;
        if ($entry === null) {
            return null;
        }
        unset($this->entries[$key]);
        if ($entry['expiresAt'] <= Js::now()) {
            return null;
        }
        $this->entries[$key] = $entry;

        return $entry['value'];
    }

    public function has(string $key): bool
    {
        return $this->get($key) !== null;
    }

    /** Grava o valor; acima do limite, descarta os itens usados há mais tempo. */
    public function set(string $key, mixed $value, ?int $ttlMs = null): void
    {
        unset($this->entries[$key]);
        $this->entries[$key] = ['value' => $value, 'expiresAt' => Js::now() + ($ttlMs ?? $this->ttlMs)];
        while (count($this->entries) > $this->max) {
            unset($this->entries[array_key_first($this->entries)]);
        }
    }

    public function delete(string $key): void
    {
        unset($this->entries[$key]);
    }

    public function clear(): void
    {
        $this->entries = [];
    }

    /** Remove os itens vencidos. */
    public function prune(): void
    {
        $now = Js::now();
        foreach ($this->entries as $key => $entry) {
            if ($entry['expiresAt'] <= $now) {
                unset($this->entries[$key]);
            }
        }
    }

    public function size(): int
    {
        return count($this->entries);
    }
}
