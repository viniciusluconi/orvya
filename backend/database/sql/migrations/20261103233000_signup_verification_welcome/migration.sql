ALTER TABLE "User"
  ADD COLUMN "emailVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "signupSources" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "signupSourceOther" TEXT,
  ADD COLUMN "welcomeOabPending" BOOLEAN NOT NULL DEFAULT false;
-- Contas existentes mantêm o primeiro acesso já realizado.
ALTER TABLE "User" ALTER COLUMN "welcomeOabPending" SET DEFAULT true;
ALTER TABLE "LawsuitMonitor" ADD COLUMN "autoImport" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "autoImportPending" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "PendingSignup" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "payloadEnc" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PendingSignup_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PendingSignup_tokenHash_key" ON "PendingSignup"("tokenHash");
CREATE INDEX "PendingSignup_createdAt_idx" ON "PendingSignup"("createdAt");
REVOKE ALL ON "PendingSignup" FROM orvya_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON "PendingSignup" TO orvya_admin;
