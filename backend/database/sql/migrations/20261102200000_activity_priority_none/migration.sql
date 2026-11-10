-- Nova escala de prioridade: 0 = sem prioridade, 1 = baixa, 2 = média, 3 = alta.
-- O antigo 0 ("Baixa", valor padrão de toda atividade) passa a "sem prioridade"; média e alta sobem um nível.
UPDATE "Activity" SET "priority" = "priority" + 1 WHERE "priority" > 0;
UPDATE "WorkflowStep" SET "priority" = "priority" + 1 WHERE "priority" > 0;
