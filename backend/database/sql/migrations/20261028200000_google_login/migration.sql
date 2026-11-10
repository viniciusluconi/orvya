-- Login com Google (OpenID Connect): vínculo da conta Google pelo `sub` do ID token.
ALTER TABLE "User" ADD COLUMN "googleSub" TEXT;
ALTER TABLE "User" ADD COLUMN "googleEmail" TEXT;
ALTER TABLE "User" ADD COLUMN "googleLinkedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "User_googleSub_key" ON "User"("googleSub");
