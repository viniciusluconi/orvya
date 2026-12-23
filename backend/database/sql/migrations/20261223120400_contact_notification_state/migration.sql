-- Avisos ao cliente: andamento compartilhado depois de criado e audiência remarcada também são novidade.

-- Quando o andamento manual passou a ser compartilhado com o cliente (nulo nos antigos: vale a criação).
ALTER TABLE "Movement" ADD COLUMN "sharedAt" TIMESTAMP(3);
-- Data e local de cada audiência futura já avisada, por atividade, para avisar de novo só quando mudam.
ALTER TABLE "ContactNotification" ADD COLUMN "sentHearings" JSONB;
