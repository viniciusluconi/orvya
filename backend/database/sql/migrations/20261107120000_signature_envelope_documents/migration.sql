-- Envelope com vários documentos: o signatário lê todos em sequência (artefato COMBINED) e assina uma
-- vez; cada documento gera a sua via selada. As FKs compostas por escritório vêm de prisma/sql/rls.sql.
ALTER TYPE "SignatureArtifactKind" ADD VALUE IF NOT EXISTS 'COMBINED' BEFORE 'FINAL';

ALTER TABLE "SignatureArtifact" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;
DROP INDEX "SignatureArtifact_envelopeId_kind_key";
CREATE UNIQUE INDEX "SignatureArtifact_envelopeId_kind_position_key" ON "SignatureArtifact"("envelopeId", "kind", "position");

CREATE TABLE "SignatureEnvelopeDocument" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "envelopeId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "documentId" TEXT NOT NULL,
    "signedDocumentId" TEXT,
    "title" TEXT NOT NULL,
    "publicCode" TEXT NOT NULL,
    "pages" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignatureEnvelopeDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SignatureEnvelopeDocument_signedDocumentId_key" ON "SignatureEnvelopeDocument"("signedDocumentId");
CREATE UNIQUE INDEX "SignatureEnvelopeDocument_publicCode_key" ON "SignatureEnvelopeDocument"("publicCode");
CREATE UNIQUE INDEX "SignatureEnvelopeDocument_envelopeId_position_key" ON "SignatureEnvelopeDocument"("envelopeId", "position");
CREATE UNIQUE INDEX "SignatureEnvelopeDocument_envelopeId_documentId_key" ON "SignatureEnvelopeDocument"("envelopeId", "documentId");
CREATE INDEX "SignatureEnvelopeDocument_tenantId_idx" ON "SignatureEnvelopeDocument"("tenantId");
CREATE INDEX "SignatureEnvelopeDocument_documentId_idx" ON "SignatureEnvelopeDocument"("documentId");

ALTER TABLE "SignatureEnvelopeDocument" ADD CONSTRAINT "SignatureEnvelopeDocument_envelopeId_fkey" FOREIGN KEY ("envelopeId") REFERENCES "SignatureEnvelope"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SignatureEnvelopeDocument" ADD CONSTRAINT "SignatureEnvelopeDocument_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SignatureEnvelopeDocument" ADD CONSTRAINT "SignatureEnvelopeDocument_signedDocumentId_fkey" FOREIGN KEY ("signedDocumentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Sem BYPASSRLS o proprietário veria o envelope vazio e nenhum envelope existente ganharia a sua linha.
ALTER TABLE "SignatureEnvelope" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "SignatureEnvelopeDocument" ("tenantId", "id", "envelopeId", "position", "documentId", "signedDocumentId", "title", "publicCode", "pages", "createdAt")
SELECT e."tenantId", 'sd' || e."id", e."id", 0, e."documentId", e."signedDocumentId", e."title", e."publicCode", jsonb_array_length(e."pages"), e."createdAt"
FROM "SignatureEnvelope" e;
ALTER TABLE "SignatureEnvelope" FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON "SignatureEnvelopeDocument" TO orvya_app, orvya_admin;
ALTER TABLE "SignatureEnvelopeDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SignatureEnvelopeDocument" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SignatureEnvelopeDocument";
CREATE POLICY tenant_isolation ON "SignatureEnvelopeDocument" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
