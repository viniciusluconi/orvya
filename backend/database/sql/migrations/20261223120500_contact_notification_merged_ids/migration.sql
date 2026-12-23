-- Avisos ao cliente: ids dos avisos iguais que a mescla de contatos juntou neste. O link de descadastro dos e-mails já
-- enviados leva o id do aviso antigo e precisa alcançar o que ficou.
ALTER TABLE "ContactNotification" ADD COLUMN "mergedIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
