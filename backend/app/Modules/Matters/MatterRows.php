<?php

namespace App\Modules\Matters;

use App\Models\Matter;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Facades\DB as Database;

/** Escrita crua na linha do processo, compartilhada pelas facetas do módulo (versão otimista e update com 404). */
final class MatterRows
{
    public static function bumpVersion(): mixed
    {
        return Database::raw('"version" + 1');
    }

    /** `matter.update` do Prisma: registro inexistente responde 404. @param array<string, mixed> $data */
    public static function updateMatter(string $id, array $data): void
    {
        if (Matter::query()->where('id', $id)->update($data) === 0) {
            throw (new ModelNotFoundException)->setModel(Matter::class, [$id]);
        }
    }
}
