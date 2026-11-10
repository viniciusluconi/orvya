-- Atividades podem ter uma equipe como responsável (no lugar de um usuário).
ALTER TABLE "Activity" ALTER COLUMN "responsibleId" DROP NOT NULL;
ALTER TABLE "Activity" ADD COLUMN "responsibleTeamId" TEXT;
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_responsible_one_check"
  CHECK (("responsibleId" IS NULL) <> ("responsibleTeamId" IS NULL));

CREATE INDEX "Activity_tenantId_responsibleTeamId_status_idx" ON "Activity"("tenantId", "responsibleTeamId", "status");

ALTER TABLE "Activity" ADD CONSTRAINT "Activity_responsibleTeamId_fkey" FOREIGN KEY ("responsibleTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
