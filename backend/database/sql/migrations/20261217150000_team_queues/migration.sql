-- Filas da equipe: lista de tarefas compartilhada com os membros de uma equipe. As tarefas entram sem responsável (da
-- equipe) até alguém "Pegar"; o gestor distribui uma a uma ou em rodízio (`lastAssignedUserId` guarda a vez).
ALTER TABLE "TaskList" ADD COLUMN "teamId" TEXT;
ALTER TABLE "TaskList" ADD COLUMN "lastAssignedUserId" TEXT;
CREATE INDEX "TaskList_tenantId_teamId_idx" ON "TaskList"("tenantId", "teamId");
-- Equipe excluída: a fila vira uma lista comum de quem a criou, sem perder as tarefas.
ALTER TABLE "TaskList" ADD CONSTRAINT "TaskList_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;
