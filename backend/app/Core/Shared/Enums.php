<?php

namespace App\Core\Shared;

/** Enums de domínio e rótulos pt-BR (packages/shared/src/enums.ts). */
final class Enums
{
    /** Tipos agendáveis (agenda, kanban, workflows, publicações). O Registro só existe na aba Atividades do processo. */
    public const ACTIVITY_TYPES = ['TASK', 'EVENT', 'DEADLINE', 'HEARING'];

    public const RECORD_TYPE = 'RECORD';

    public const ALL_ACTIVITY_TYPES = ['TASK', 'EVENT', 'DEADLINE', 'HEARING', 'RECORD'];

    public const ACTIVITY_TYPE_LABEL = ['TASK' => 'Tarefa', 'EVENT' => 'Evento', 'DEADLINE' => 'Prazo', 'HEARING' => 'Audiência', 'RECORD' => 'Registro'];

    public const ACTIVITY_STATUSES = ['OPEN', 'DONE', 'CANCELED'];

    public const ACTIVITY_STATUS_LABEL = ['OPEN' => 'A concluir', 'DONE' => 'Concluída', 'CANCELED' => 'Cancelada'];

    /** Prioridade da atividade: 0 = sem prioridade (padrão), 1 = baixa, 2 = média, 3 = alta. */
    public const PRIORITY_LABEL = [0 => 'Sem prioridade', 1 => 'Baixa', 2 => 'Média', 3 => 'Alta'];

    /** Níveis na ordem das listas de escolha: da mais alta para "sem prioridade". */
    public const PRIORITY_LEVELS = [3, 2, 1, 0];

    public const MODALITIES = ['PRESENCIAL', 'VIRTUAL', 'HIBRIDO', 'NAO_SE_APLICA'];

    public const MODALITY_LABEL = ['PRESENCIAL' => 'Presencial', 'VIRTUAL' => 'Virtual', 'HIBRIDO' => 'Híbrido', 'NAO_SE_APLICA' => 'Não se aplica'];

    public const RECURRENCE_RULES = ['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'BIWEEKLY', 'QUARTERLY', 'SEMIANNUAL'];

    public const RECURRENCE_LABEL = [
        'DAILY' => 'Todos os dias', 'WEEKDAYS' => 'De segunda a sexta', 'WEEKLY' => 'Toda semana', 'MONTHLY' => 'Todo mês',
        'YEARLY' => 'Todo ano', 'BIWEEKLY' => 'A cada 2 semanas', 'QUARTERLY' => 'A cada 3 meses', 'SEMIANNUAL' => 'A cada 6 meses',
    ];

    public const ACCESS_PROFILES = ['COLLABORATOR', 'SUPERVISED_LAWYER', 'AUTONOMOUS_LAWYER', 'COORDINATOR'];

    public const ACCESS_PROFILE_LABEL = [
        'COLLABORATOR' => 'Colaborador', 'SUPERVISED_LAWYER' => 'Advogado supervisionado',
        'AUTONOMOUS_LAWYER' => 'Advogado com autonomia', 'COORDINATOR' => 'Coordenador',
    ];

    public const MATTER_TYPE_LABEL = ['LAWSUIT' => 'Judicial', 'CASE' => 'Extrajudicial'];

    public const MATTER_STATUS_LABEL = ['ACTIVE' => 'Ativo', 'CLOSED' => 'Encerrado'];

    public const INSTANCES = ['FIRST', 'SECOND', 'SUPERIOR', 'SUPREME', 'OTHER'];

    public const INSTANCE_LABEL = ['FIRST' => '1º Grau', 'SECOND' => '2º Grau', 'SUPERIOR' => 'Superior', 'SUPREME' => 'Supremo', 'OTHER' => 'Outra'];

    public const VISIBILITY_LABEL = ['PUBLIC' => 'Público', 'PRIVATE' => 'Privado', 'TEAM' => 'Equipe'];

    public const TENANT_STATUS_LABEL = ['TRIAL' => 'Trial', 'ACTIVE' => 'Ativo', 'PAST_DUE' => 'Inadimplente', 'SUSPENDED' => 'Suspenso', 'CANCELED' => 'Cancelado'];

    public const ALERT_CATEGORIES = ['PUBLICATION', 'MOVEMENT', 'LAWSUIT', 'TASK', 'CALENDAR', 'FINANCIAL', 'CUSTOMER_PORTAL', 'INTEGRATION', 'OTHER'];

    public const ALERT_CATEGORY_LABEL = [
        'PUBLICATION' => 'Publicações', 'MOVEMENT' => 'Andamentos', 'LAWSUIT' => 'Processos', 'TASK' => 'Tarefas', 'CALENDAR' => 'Agenda',
        'FINANCIAL' => 'Financeiro', 'CUSTOMER_PORTAL' => 'Portal do Cliente', 'INTEGRATION' => 'Integração', 'OTHER' => 'Outros',
    ];

    public const DEMAND_RISK_LABEL = [1 => 'Provável', 2 => 'Possível', 3 => 'Remoto'];

    public const DEMAND_CHARGE_TYPE_LABEL = [1 => 'Original', 2 => 'Corrigido'];

    public const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

    public const USER_GENDERS = ['MALE', 'FEMALE'];
}
