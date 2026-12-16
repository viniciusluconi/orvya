-- Insights do cliente pelo Captain (card na ficha do contato): o último gerado por pessoa, porque depende do que cada um
-- vê (processos, atendimentos e o financeiro). Gerar de novo ("Refazer") substitui.
CREATE TABLE "CaptainContactInsight" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "notes" JSONB NOT NULL DEFAULT '[]',
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CaptainContactInsight_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CaptainContactInsight_tenantId_contactId_userId_key" ON "CaptainContactInsight"("tenantId", "contactId", "userId");
ALTER TABLE "CaptainContactInsight" ADD CONSTRAINT "CaptainContactInsight_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CaptainContactInsight" ADD CONSTRAINT "CaptainContactInsight_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
