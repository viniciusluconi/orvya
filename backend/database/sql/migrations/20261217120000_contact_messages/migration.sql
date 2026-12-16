-- Mensagens individuais ao cliente (e-mail ou WhatsApp), com modelos e respostas rápidas do escritório.

-- Modelos do escritório: TEMPLATE (assunto e texto) e QUICK (resposta rápida, só texto). Variáveis {{cliente.nome}} etc.
CREATE TABLE "MessageTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'TEMPLATE',
    "name" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MessageTemplate_tenantId_kind_name_idx" ON "MessageTemplate"("tenantId", "kind", "name");

-- Mensagem enviada a um contato, opcionalmente ligada a um processo. O e-mail segue em OutboundMessage (status do envio);
-- o WhatsApp fica registrado no clique que abre a conversa.
CREATE TABLE "ContactMessage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "matterId" TEXT,
    "channel" TEXT NOT NULL,
    "toAddress" TEXT NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "templateId" TEXT,
    "sentById" TEXT NOT NULL,
    "outboundMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContactMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ContactMessage_tenantId_contactId_createdAt_idx" ON "ContactMessage"("tenantId", "contactId", "createdAt");
CREATE INDEX "ContactMessage_tenantId_matterId_createdAt_idx" ON "ContactMessage"("tenantId", "matterId", "createdAt");
ALTER TABLE "ContactMessage" ADD CONSTRAINT "ContactMessage_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContactMessage" ADD CONSTRAINT "ContactMessage_matterId_fkey" FOREIGN KEY ("matterId") REFERENCES "Matter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Descadastro do cliente pelo link do rodapé: o escritório não envia mais e-mails a ele por aqui.
ALTER TABLE "Contact" ADD COLUMN "messagesOptOutAt" TIMESTAMP(3);
