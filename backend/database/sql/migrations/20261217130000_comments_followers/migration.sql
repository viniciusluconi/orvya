-- Comentários com @menção no processo, no atendimento e no contato, e "Seguir" processo e atendimento.

-- Comentário de registro: além da atividade (que já existia), processo, atendimento ou contato.
ALTER TABLE "Comment" ADD COLUMN "consultationId" TEXT;
ALTER TABLE "Comment" ADD COLUMN "contactId" TEXT;
CREATE INDEX "Comment_tenantId_matterId_createdAt_idx" ON "Comment"("tenantId", "matterId", "createdAt");
CREATE INDEX "Comment_tenantId_consultationId_createdAt_idx" ON "Comment"("tenantId", "consultationId", "createdAt");
CREATE INDEX "Comment_tenantId_contactId_createdAt_idx" ON "Comment"("tenantId", "contactId", "createdAt");
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "Consultation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- NOT VALID: linhas antigas sem processo existente não travam a migração; as novas são conferidas.
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

-- Quem segue o processo ou o atendimento recebe os mesmos avisos do responsável (andamentos, publicações, comentários
-- e prazos), conforme as próprias preferências.
CREATE TABLE "RecordFollower" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matterId" TEXT,
    "consultationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RecordFollower_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RecordFollower_one_record" CHECK (("matterId" IS NULL) <> ("consultationId" IS NULL))
);
CREATE UNIQUE INDEX "RecordFollower_tenantId_userId_matterId_key" ON "RecordFollower"("tenantId", "userId", "matterId");
CREATE UNIQUE INDEX "RecordFollower_tenantId_userId_consultationId_key" ON "RecordFollower"("tenantId", "userId", "consultationId");
CREATE INDEX "RecordFollower_tenantId_matterId_idx" ON "RecordFollower"("tenantId", "matterId");
CREATE INDEX "RecordFollower_tenantId_consultationId_idx" ON "RecordFollower"("tenantId", "consultationId");
ALTER TABLE "RecordFollower" ADD CONSTRAINT "RecordFollower_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecordFollower" ADD CONSTRAINT "RecordFollower_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "Consultation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecordFollower" ADD CONSTRAINT "RecordFollower_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Processo do aviso (comentário no processo): a caixa de avisos esconde o aviso de quem deixou de ver o processo.
ALTER TABLE "Alert" ADD COLUMN "matterId" TEXT;
