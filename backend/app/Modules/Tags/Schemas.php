<?php

namespace App\Modules\Tags;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação das etiquetas (packages/shared/src/schemas/tags.ts). */
final class Schemas
{
    /**
     * Paleta fixa: as famílias de cor da marca (o tema do app prende as demais paletas do Tailwind a elas), para cada
     * cor sair diferente das outras. A interface converte a chave em cor, nos temas claro e escuro.
     */
    public const COLORS = ['gray', 'red', 'amber', 'yellow', 'green', 'blue'];

    /** Registros que recebem etiquetas. */
    public const ENTITIES = ['CONTACT', 'MATTER', 'CONSULTATION'];

    /** Etiquetas por escritório: o bastante para organizar sem virar uma segunda lista de assuntos. */
    public const MAX_TAGS = 100;

    /** Etiquetas por registro. */
    public const MAX_PER_RECORD = 20;

    public static function tag(): Schema
    {
        return Z::object([
            'name' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(40, 'Máximo de 40 caracteres'),
            'color' => Z::enum(self::COLORS, 'Escolha a cor'),
        ]);
    }

    /** Etiquetas exatas de um registro (chips da ficha). */
    public static function assign(): Schema
    {
        return Z::object([
            'entity' => Z::enum(self::ENTITIES),
            'id' => Z::string()->min(1),
            'tagIds' => Z::array(Z::string()->min(1))->max(self::MAX_PER_RECORD, 'Máximo de '.self::MAX_PER_RECORD.' etiquetas por registro'),
        ]);
    }

    /** Ação em lote "Etiquetar": acrescenta (ou tira) as etiquetas dos registros selecionados. */
    public static function apply(): Schema
    {
        return Z::object([
            'entity' => Z::enum(self::ENTITIES),
            'ids' => Z::array(Z::string()->min(1))->min(1, 'Selecione ao menos um registro')->max(500, 'Máximo de 500 registros por vez'),
            'tagIds' => Z::array(Z::string()->min(1))->min(1, 'Escolha ao menos uma etiqueta')->max(self::MAX_PER_RECORD),
            'mode' => Z::enum(['ADD', 'REMOVE'])->default('ADD'),
        ]);
    }
}
