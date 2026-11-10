-- Restrição dos itens desvinculados de processo restrito excluído (AUTZ-01). O processo excluído continua na
-- tabela (soft delete) e guarda quem o via; sem esta coluna o item viraria público ao perder o matterId.
-- Itens desvinculados antes desta migração não têm de onde recuperar o processo de origem e seguem públicos.
-- As FKs compostas por escritório são aplicadas em seguida por prisma/sql/rls.sql (db:rls).
ALTER TABLE "Activity" ADD COLUMN "restrictedMatterId" TEXT;
ALTER TABLE "Consultation" ADD COLUMN "restrictedMatterId" TEXT;
ALTER TABLE "Document" ADD COLUMN "restrictedMatterId" TEXT;

CREATE INDEX "Activity_tenantId_restrictedMatterId_idx" ON "Activity"("tenantId", "restrictedMatterId");
CREATE INDEX "Consultation_tenantId_restrictedMatterId_idx" ON "Consultation"("tenantId", "restrictedMatterId");
CREATE INDEX "Document_tenantId_restrictedMatterId_idx" ON "Document"("tenantId", "restrictedMatterId");

ALTER TABLE "Activity" ADD CONSTRAINT "Activity_restrictedMatterId_fkey" FOREIGN KEY ("restrictedMatterId") REFERENCES "Matter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Consultation" ADD CONSTRAINT "Consultation_restrictedMatterId_fkey" FOREIGN KEY ("restrictedMatterId") REFERENCES "Matter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Document" ADD CONSTRAINT "Document_restrictedMatterId_fkey" FOREIGN KEY ("restrictedMatterId") REFERENCES "Matter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Vínculo com atendimento vira relação para o filtro de visibilidade alcançar o atendimento oculto (AUTZ-07).
-- A FK composta de rls.sql já garante esses valores; estas só expõem a relação ao Prisma.
ALTER TABLE "Document" ADD CONSTRAINT "Document_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "Consultation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Honorary" ADD CONSTRAINT "Honorary_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "Consultation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "Consultation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Timesheet" ADD CONSTRAINT "Timesheet_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "Consultation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
