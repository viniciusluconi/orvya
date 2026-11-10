CREATE TYPE "PlatformArea" AS ENUM ('CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS');

-- Mantém o acesso dos administradores existentes até que seja limitado explicitamente.
ALTER TABLE "User" ADD COLUMN "platformAreas" "PlatformArea"[] NOT NULL
  DEFAULT ARRAY['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS']::"PlatformArea"[];

-- Recupera o administrador original em instalações antigas sem o identificador preenchido.
UPDATE "InstallationState"
SET "firstSuperAdminId" = (
  SELECT "id" FROM "User" WHERE "platformRole" = 'SUPER_ADMIN'
  ORDER BY "createdAt", "id" LIMIT 1
)
WHERE "completedAt" IS NOT NULL AND "firstSuperAdminId" IS NULL;

UPDATE "User" SET "platformRole" = 'SUPER_ADMIN', "isActive" = true,
  "platformAreas" = ARRAY['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS']::"PlatformArea"[]
WHERE "id" IN (SELECT "firstSuperAdminId" FROM "InstallationState");
