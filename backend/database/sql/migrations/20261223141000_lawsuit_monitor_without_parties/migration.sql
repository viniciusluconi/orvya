-- Busca por OAB: números que as fontes mostraram sem as duas partes, fora da lista de processos. A mensagem da busca cita só os
-- primeiros; a lista completa fica aqui, e as releituras semanais somam os novos.
ALTER TABLE "LawsuitMonitor" ADD COLUMN "withoutParties" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
