-- Visões salvas das listas (Contatos, Processos, Atendimentos, Tarefas e Cobranças): filtros, colunas e ordenação
-- guardados com nome, da pessoa, de uma equipe ou do escritório todo. As abas padrão (Todos, Meus, Sem responsável)
-- não ficam no banco.
CREATE TABLE "SavedView" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'PERSONAL',
    "teamId" TEXT,
    "config" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SavedView_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SavedView_tenantId_module_idx" ON "SavedView"("tenantId", "module");
CREATE INDEX "SavedView_tenantId_ownerId_idx" ON "SavedView"("tenantId", "ownerId");

-- Ordem das abas de cada pessoa em cada lista: reordenar uma visão compartilhada não muda a ordem dos colegas.
CREATE TABLE "SavedViewOrder" (
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "viewIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SavedViewOrder_pkey" PRIMARY KEY ("tenantId", "userId", "module")
);
