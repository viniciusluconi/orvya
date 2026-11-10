-- Avisos do selo pendentes (REL-08). Coluna nula: o código anterior a ignora, e envelopes já
-- selados ficam sem marcador, porque não há como saber se os avisos deles saíram.
ALTER TABLE "SignatureEnvelope" ADD COLUMN "finalNoticeDueAt" TIMESTAMPTZ(3);

CREATE INDEX "SignatureEnvelope_finalNoticeDueAt_idx" ON "SignatureEnvelope"("finalNoticeDueAt");
