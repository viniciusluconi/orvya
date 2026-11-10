ALTER TABLE "FinancialEntry" ADD COLUMN "attachmentKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
