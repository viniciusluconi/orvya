<?php

namespace App\Core\Shared\Schemas;

use App\Core\Shared\Enums;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Modelos de atividades (packages/shared/src/schemas/workflows.ts). */
class Workflows
{
    public const WORKFLOW_BASE_DATES = ['ACTIVITY_DATE', 'CREATION_DATE'];

    public const WORKFLOW_BASE_DATE_LABEL = ['ACTIVITY_DATE' => 'data da atividade', 'CREATION_DATE' => 'data da criação'];

    public const WORKFLOW_RESPONSIBLE_MODES = ['CREATOR', 'ACTIVITY_RESPONSIBLE', 'SPECIFIC_USER'];

    public const WORKFLOW_RESPONSIBLE_LABEL = ['CREATOR' => 'Criador da tarefa', 'ACTIVITY_RESPONSIBLE' => 'Responsável pela atividade', 'SPECIFIC_USER' => 'Uma pessoa específica'];

    public static function workflowStep(): Schema
    {
        return Z::object([
            'id' => Z::string()->optional(),
            'type' => Z::enum(Enums::ACTIVITY_TYPES)->default('TASK'),
            'title' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(500, 'Máximo de 500 caracteres'),
            'sign' => Z::union([Z::literal(1), Z::literal(-1)])->default(1),
            'days' => Z::coerceNumber()->int()->min(0, 'Mínimo 0')->max(3650),
            'businessDays' => Z::boolean()->default(true),
            'baseDate' => Z::enum(self::WORKFLOW_BASE_DATES)->default('ACTIVITY_DATE'),
            'priority' => Z::coerceNumber()->int()->min(0)->max(3)->default(0),
            'responsibleMode' => Z::enum(self::WORKFLOW_RESPONSIBLE_MODES)->default('ACTIVITY_RESPONSIBLE'),
            'responsibleUserId' => Z::string()->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null),
        ])->superRefine(static function ($s, $ctx) {
            if ($s['responsibleMode'] === 'SPECIFIC_USER' && ! Js::truthy($s['responsibleUserId'] ?? null)) {
                $ctx->addIssue(['path' => ['responsibleUserId'], 'message' => 'Obrigatório']);
            }
        });
    }

    public static function workflow(): Schema
    {
        return Z::object([
            'title' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(116, 'Máximo de 116 caracteres'),
            'description' => Z::string()->trim()->max(256, 'Máximo de 256 caracteres')->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null),
            'steps' => Z::array(self::workflowStep())->max(100)->default([]),
        ]);
    }

    public static function workflowPreview(): Schema
    {
        return Z::object(['baseDate' => Common::isoDate()->optional()->nullable()]);
    }

    /** Pré-visualização sem salvar (editor). */
    public static function draftPreview(): Schema
    {
        return Z::object([
            'baseDate' => Common::isoDate()->optional()->nullable(),
            'steps' => Z::array(Z::object([
                'sign' => Z::coerceNumber()->int()->default(1),
                'days' => Z::coerceNumber()->int()->min(0)->max(3650)->default(0),
                'businessDays' => Z::boolean()->default(true),
                'baseDate' => Z::enum(self::WORKFLOW_BASE_DATES)->default('ACTIVITY_DATE'),
            ]))->max(100),
        ]);
    }
}
