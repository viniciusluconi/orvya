-- Comunicação que o DJEN devolve sem identificador ou data: ela volta em toda releitura do período. A pesquisa guarda as que já
-- contou ("unreadableKeys", a chave do conteúdo) e quantas falta avisar ("unreadablePending"), no mesmo commit da leitura.
ALTER TABLE "PublicationSearch"
  ADD COLUMN "unreadableKeys" TEXT[],
  ADD COLUMN "unreadablePending" INTEGER NOT NULL DEFAULT 0;
