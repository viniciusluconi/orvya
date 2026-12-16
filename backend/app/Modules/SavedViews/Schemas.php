<?php

namespace App\Modules\SavedViews;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação das visões salvas das listas (packages/shared/src/schemas/savedViews.ts). */
final class Schemas
{
    /** Listas com visões salvas. */
    public const MODULES = ['CONTACTS', 'MATTERS', 'CONSULTATIONS', 'TASKS', 'CHARGES'];

    /** Só a pessoa, uma equipe ou o escritório todo. */
    public const VISIBILITIES = ['PERSONAL', 'TEAM', 'OFFICE'];

    /** Visões que cada pessoa cria por lista. */
    public const MAX_PER_USER = 30;

    /** Parâmetros da URL guardados numa visão (filtros, colunas, ordenação). */
    private const MAX_PARAMS = 30;

    public static function module(): Schema
    {
        return Z::object(['module' => Z::enum(self::MODULES)]);
    }

    private static function name(): Schema
    {
        return Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(40, 'Máximo de 40 caracteres');
    }

    /** Configuração: os parâmetros da URL da lista, como texto (sem a página nem a própria aba). */
    private static function config(): Schema
    {
        return Z::object([
            'params' => Z::record(Z::string()->min(1)->max(40), Z::string()->max(4000))
                ->refine(static fn ($v) => count((array) $v) <= self::MAX_PARAMS, 'Filtros demais nesta visão')
                ->default([]),
        ]);
    }

    public static function create(): Schema
    {
        return Z::object([
            'module' => Z::enum(self::MODULES),
            'name' => self::name(),
            'visibility' => Z::enum(self::VISIBILITIES)->default('PERSONAL'),
            'teamId' => Z::string()->min(1)->optional()->nullable(),
            'config' => self::config(),
        ])->superRefine(static function ($v, $ctx) {
            if ($v['visibility'] === 'TEAM' && empty($v['teamId'])) {
                $ctx->addIssue(['path' => ['teamId'], 'message' => 'Escolha a equipe']);
            }
        });
    }

    /** Renomear, mudar quem vê ou gravar os filtros atuais: só os campos enviados mudam. */
    public static function update(): Schema
    {
        return Z::object([
            'name' => self::name()->optional(),
            'visibility' => Z::enum(self::VISIBILITIES)->optional(),
            'teamId' => Z::string()->min(1)->optional()->nullable(),
            'config' => self::config()->optional(),
        ]);
    }

    public static function order(): Schema
    {
        return Z::object([
            'module' => Z::enum(self::MODULES),
            'ids' => Z::array(Z::string()->min(1))->max(200),
        ]);
    }
}
