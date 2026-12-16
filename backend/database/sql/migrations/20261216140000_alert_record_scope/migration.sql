-- Registro do aviso (atividade, documento ou atendimento): a caixa de avisos reconfere se a pessoa ainda o vê.
ALTER TABLE "Alert" ADD COLUMN "activityId" TEXT;
ALTER TABLE "Alert" ADD COLUMN "documentId" TEXT;
ALTER TABLE "Alert" ADD COLUMN "consultationId" TEXT;
