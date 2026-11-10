-- Conferência automática da foto do documento (OCR + rosto): fotos antigas ficam sem análise e
-- precisam ser refeitas antes de assinar.
ALTER TABLE "SignatureIdPhoto" ADD COLUMN IF NOT EXISTS "analysis" JSONB;
