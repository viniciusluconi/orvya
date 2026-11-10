-- Guarda de ordem dos webhooks Asaas do escritório (auditoria 02, F-01). Aditiva e anulável:
-- registros existentes começam sem marca e aceitam o próximo evento; versões anteriores ignoram a coluna.
ALTER TABLE "FinancialEntry" ADD COLUMN "asaasLastEventAt" TIMESTAMP(3);
ALTER TABLE "Bill" ADD COLUMN "asaasLastEventAt" TIMESTAMP(3);
