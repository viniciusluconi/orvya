<?php

namespace App\Modules\Repository;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

final class Schemas
{
    public static function github(): Schema
    {
        return Z::object(['token' => Z::string()->trim()->min(1, 'Informe o token.')->max(500)]);
    }

    public static function enabled(): Schema
    {
        return Z::object(['enabled' => Z::boolean()]);
    }

    public static function gitTask(): Schema
    {
        return Z::object([
            'kind' => Z::enum(['git.status', 'git.message', 'git.commit', 'git.push', 'git.pull']),
            'message' => Z::string()->max(2000)->optional()->nullable(),
        ]);
    }
}
