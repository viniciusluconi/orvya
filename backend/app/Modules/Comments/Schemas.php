<?php

namespace App\Modules\Comments;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação dos comentários de registro e do "Seguir". */
final class Schemas
{
    public const ENTITIES = ['MATTER', 'CONSULTATION', 'CONTACT'];

    /** Só processo e atendimento têm "Seguir" (o contato não tem avisos próprios). */
    public const FOLLOWABLE = ['MATTER', 'CONSULTATION'];

    public const MAX_TEXT = 5000;

    public const MAX_MENTIONS = 20;

    public static function ref(array $entities = self::ENTITIES): Schema
    {
        return Z::object([
            'entity' => Z::enum($entities),
            'id' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
        ]);
    }

    public static function comment(): Schema
    {
        return Z::object([
            'entity' => Z::enum(self::ENTITIES),
            'id' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
            'text' => Z::string('Obrigatório')->trim()->min(1, 'Escreva o comentário')->max(self::MAX_TEXT, 'Máximo de '.self::MAX_TEXT.' caracteres'),
            'mentions' => Z::array(Z::string()->min(1))->max(self::MAX_MENTIONS, 'Máximo de '.self::MAX_MENTIONS.' menções')->default([]),
        ]);
    }
}
