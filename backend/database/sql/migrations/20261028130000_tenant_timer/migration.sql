-- O estado do cronômetro pertence ao escritório, inclusive para usuários com
-- múltiplos vínculos. Preserva todos os registros existentes.
ALTER TABLE "TimerSession" DROP CONSTRAINT "TimerSession_pkey";
ALTER TABLE "TimerSession" ADD CONSTRAINT "TimerSession_pkey" PRIMARY KEY ("tenantId", "userId");
