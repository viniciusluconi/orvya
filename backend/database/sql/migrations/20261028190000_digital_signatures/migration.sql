-- CreateEnum
CREATE TYPE "SignatureEnvelopeStatus" AS ENUM ('DRAFT', 'IN_PROGRESS', 'COMPLETED', 'REFUSED', 'CANCELED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SignatureSignerStatus" AS ENUM ('PENDING', 'WAITING_TURN', 'INVITED', 'VIEWED', 'SIGNED', 'REFUSED');

-- CreateEnum
CREATE TYPE "SignatureDelivery" AS ENUM ('EMAIL', 'LINK');

-- CreateEnum
CREATE TYPE "SignatureFieldType" AS ENUM ('SIGNATURE', 'INITIALS', 'DATE_SIGNED', 'FULL_NAME', 'CPF', 'TEXT');

-- CreateEnum
CREATE TYPE "SignatureArtifactKind" AS ENUM ('ORIGINAL', 'PREPARED', 'FINAL', 'REPORT');

-- CreateEnum
CREATE TYPE "SignatureIdPhotoSide" AS ENUM ('FRONT', 'BACK');

-- CreateEnum
CREATE TYPE "SignatureSealStatus" AS ENUM ('PENDING', 'READY', 'FAILED');

-- AlterTable
ALTER TABLE "Plan" ADD COLUMN     "maxSignatureSends" INTEGER NOT NULL DEFAULT -1;

-- CreateTable
CREATE TABLE "SignatureEnvelope" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "signedDocumentId" TEXT,
    "createdById" TEXT,
    "title" TEXT NOT NULL,
    "message" TEXT,
    "status" "SignatureEnvelopeStatus" NOT NULL DEFAULT 'DRAFT',
    "sequential" BOOLEAN NOT NULL DEFAULT false,
    "activeGroup" INTEGER,
    "expiresInDays" INTEGER NOT NULL DEFAULT 30,
    "expiresAt" TIMESTAMPTZ(3),
    "publicCode" TEXT NOT NULL,
    "pages" JSONB NOT NULL DEFAULT '[]',
    "fieldsVersion" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMPTZ(3),
    "quotaConsumedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "canceledAt" TIMESTAMPTZ(3),
    "cancelReason" TEXT,
    "refusedReason" TEXT,
    "sealStatus" "SignatureSealStatus",
    "sealInfo" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3),
    "lastError" TEXT,
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SignatureEnvelope_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureSigner" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "envelopeId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "group" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "cpf" TEXT,
    "birthDate" DATE,
    "delivery" "SignatureDelivery" NOT NULL DEFAULT 'LINK',
    "requireEmailCode" BOOLEAN NOT NULL DEFAULT false,
    "requireIdPhotos" BOOLEAN NOT NULL DEFAULT false,
    "status" "SignatureSignerStatus" NOT NULL DEFAULT 'PENDING',
    "tokenHash" TEXT,
    "tokenEnc" TEXT,
    "tokenExpiresAt" TIMESTAMPTZ(3),
    "invitedAt" TIMESTAMPTZ(3),
    "lastInviteAt" TIMESTAMPTZ(3),
    "viewedAt" TIMESTAMPTZ(3),
    "signedAt" TIMESTAMPTZ(3),
    "refusedAt" TIMESTAMPTZ(3),
    "refusalReason" TEXT,
    "signedIp" TEXT,
    "signedUserAgent" TEXT,
    "signedLocationStatus" TEXT,
    "signedLatitude" DOUBLE PRECISION,
    "signedLongitude" DOUBLE PRECISION,
    "signedLocationAccuracy" DOUBLE PRECISION,
    "consentVersion" TEXT,
    "consentSha256" TEXT,
    "signatureImage" BYTEA,
    "signatureImageSha256" TEXT,
    "initialsImage" BYTEA,
    "initialsImageSha256" TEXT,
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMPTZ(3),
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "codeSentAt" TIMESTAMPTZ(3),
    "codeVerifiedAt" TIMESTAMPTZ(3),

    CONSTRAINT "SignatureSigner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureField" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "envelopeId" TEXT NOT NULL,
    "signerId" TEXT NOT NULL,
    "type" "SignatureFieldType" NOT NULL,
    "page" INTEGER NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "w" DOUBLE PRECISION NOT NULL,
    "h" DOUBLE PRECISION NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "label" TEXT,
    "value" TEXT,
    "filledAt" TIMESTAMPTZ(3),

    CONSTRAINT "SignatureField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureArtifact" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "envelopeId" TEXT NOT NULL,
    "kind" "SignatureArtifactKind" NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignatureArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureIdPhoto" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "envelopeId" TEXT NOT NULL,
    "signerId" TEXT NOT NULL,
    "side" "SignatureIdPhotoSide" NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SignatureIdPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureEvidence" (
    "tenantId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "envelopeId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "actor" TEXT,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "text" TEXT NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "SignatureEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SignatureEnvelope_signedDocumentId_key" ON "SignatureEnvelope"("signedDocumentId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureEnvelope_publicCode_key" ON "SignatureEnvelope"("publicCode");

-- CreateIndex
CREATE INDEX "SignatureEnvelope_tenantId_createdAt_idx" ON "SignatureEnvelope"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "SignatureEnvelope_tenantId_quotaConsumedAt_idx" ON "SignatureEnvelope"("tenantId", "quotaConsumedAt");

-- CreateIndex
CREATE INDEX "SignatureEnvelope_documentId_idx" ON "SignatureEnvelope"("documentId");

-- CreateIndex
CREATE INDEX "SignatureEnvelope_status_expiresAt_idx" ON "SignatureEnvelope"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureSigner_tokenHash_key" ON "SignatureSigner"("tokenHash");

-- CreateIndex
CREATE INDEX "SignatureSigner_tenantId_idx" ON "SignatureSigner"("tenantId");

-- CreateIndex
CREATE INDEX "SignatureSigner_envelopeId_position_idx" ON "SignatureSigner"("envelopeId", "position");

-- CreateIndex
CREATE INDEX "SignatureSigner_envelopeId_group_idx" ON "SignatureSigner"("envelopeId", "group");

-- CreateIndex
CREATE INDEX "SignatureField_tenantId_idx" ON "SignatureField"("tenantId");

-- CreateIndex
CREATE INDEX "SignatureField_envelopeId_idx" ON "SignatureField"("envelopeId");

-- CreateIndex
CREATE INDEX "SignatureField_signerId_idx" ON "SignatureField"("signerId");

-- CreateIndex
CREATE INDEX "SignatureArtifact_tenantId_idx" ON "SignatureArtifact"("tenantId");

-- CreateIndex
CREATE INDEX "SignatureArtifact_sha256_idx" ON "SignatureArtifact"("sha256");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureArtifact_envelopeId_kind_key" ON "SignatureArtifact"("envelopeId", "kind");

-- CreateIndex
CREATE INDEX "SignatureIdPhoto_tenantId_idx" ON "SignatureIdPhoto"("tenantId");

-- CreateIndex
CREATE INDEX "SignatureIdPhoto_envelopeId_idx" ON "SignatureIdPhoto"("envelopeId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureIdPhoto_signerId_side_key" ON "SignatureIdPhoto"("signerId", "side");

-- CreateIndex
CREATE INDEX "SignatureEvidence_tenantId_idx" ON "SignatureEvidence"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureEvidence_envelopeId_seq_key" ON "SignatureEvidence"("envelopeId", "seq");

-- AddForeignKey
ALTER TABLE "SignatureEnvelope" ADD CONSTRAINT "SignatureEnvelope_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureEnvelope" ADD CONSTRAINT "SignatureEnvelope_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureEnvelope" ADD CONSTRAINT "SignatureEnvelope_signedDocumentId_fkey" FOREIGN KEY ("signedDocumentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureSigner" ADD CONSTRAINT "SignatureSigner_envelopeId_fkey" FOREIGN KEY ("envelopeId") REFERENCES "SignatureEnvelope"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureField" ADD CONSTRAINT "SignatureField_envelopeId_fkey" FOREIGN KEY ("envelopeId") REFERENCES "SignatureEnvelope"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureField" ADD CONSTRAINT "SignatureField_signerId_fkey" FOREIGN KEY ("signerId") REFERENCES "SignatureSigner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureArtifact" ADD CONSTRAINT "SignatureArtifact_envelopeId_fkey" FOREIGN KEY ("envelopeId") REFERENCES "SignatureEnvelope"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureIdPhoto" ADD CONSTRAINT "SignatureIdPhoto_envelopeId_fkey" FOREIGN KEY ("envelopeId") REFERENCES "SignatureEnvelope"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureIdPhoto" ADD CONSTRAINT "SignatureIdPhoto_signerId_fkey" FOREIGN KEY ("signerId") REFERENCES "SignatureSigner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureEvidence" ADD CONSTRAINT "SignatureEvidence_envelopeId_fkey" FOREIGN KEY ("envelopeId") REFERENCES "SignatureEnvelope"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Existing plans were explicitly authorized for unlimited signatures.
UPDATE "Plan" SET "maxSignatureSends" = -1, features = COALESCE(features, '{}'::jsonb) || '{"signatures":true}'::jsonb;

CREATE UNIQUE INDEX "SignatureSigner_envelope_id_key" ON "SignatureSigner" ("envelopeId", id);
ALTER TABLE "SignatureField" ADD CONSTRAINT "SignatureField_signer_envelope_fkey" FOREIGN KEY ("envelopeId", "signerId") REFERENCES "SignatureSigner" ("envelopeId", id) ON DELETE CASCADE;
ALTER TABLE "SignatureIdPhoto" ADD CONSTRAINT "SignatureIdPhoto_signer_envelope_fkey" FOREIGN KEY ("envelopeId", "signerId") REFERENCES "SignatureSigner" ("envelopeId", id) ON DELETE CASCADE;
ALTER TABLE "SignatureEnvelope" ADD CONSTRAINT "SignatureEnvelope_days_check" CHECK ("expiresInDays" BETWEEN 1 AND 90);
ALTER TABLE "SignatureField" ADD CONSTRAINT "SignatureField_bounds_check" CHECK (page >= 1 AND x >= 0 AND y >= 0 AND w >= 4 AND h >= 4);
ALTER TABLE "SignatureSigner" ADD CONSTRAINT "SignatureSigner_location_check" CHECK (
  ("signedLocationStatus" IS NULL AND "signedLatitude" IS NULL AND "signedLongitude" IS NULL AND "signedLocationAccuracy" IS NULL)
  OR ("signedLocationStatus" IN ('DENIED','UNAVAILABLE','TIMEOUT','UNSUPPORTED') AND "signedLatitude" IS NULL AND "signedLongitude" IS NULL AND "signedLocationAccuracy" IS NULL)
  OR ("signedLocationStatus" = 'GRANTED' AND "signedLatitude" BETWEEN -90 AND 90 AND "signedLongitude" BETWEEN -180 AND 180 AND "signedLocationAccuracy" >= 0)
);
CREATE INDEX "SignatureEnvelope_seal_queue_idx" ON "SignatureEnvelope" ("nextAttemptAt") WHERE status = 'COMPLETED' AND "sealStatus" = 'PENDING';
CREATE FUNCTION signature_evidence_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR EXISTS (SELECT 1 FROM "SignatureEnvelope" WHERE id = OLD."envelopeId") THEN
    RAISE EXCEPTION 'Signature evidence is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER signature_evidence_immutable BEFORE UPDATE OR DELETE ON "SignatureEvidence" FOR EACH ROW EXECUTE FUNCTION signature_evidence_immutable();
