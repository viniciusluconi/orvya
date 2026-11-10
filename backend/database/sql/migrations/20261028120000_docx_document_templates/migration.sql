-- AlterTable
ALTER TABLE "DocumentTemplate" ADD COLUMN     "customVariables" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "fileName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sizeBytes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sourceName" TEXT,
ADD COLUMN     "storageKey" TEXT,
ALTER COLUMN "contentHtml" SET DEFAULT '';

