-- Busca automática de processos: a busca pela OAB tem um único modo (OAB_BATCH) e a modalidade do catálogo (djen.oab).
-- As buscas legadas por OAB em um tribunal (COURT_SELECTION) passam a esse modo. Resultados, vínculos,
-- tribunal escolhido e histórico são preservados; nenhuma linha é removida. Idempotente.
UPDATE "LawsuitMonitor"
   SET mode = 'OAB_BATCH'
 WHERE mode = 'COURT_SELECTION' AND "oabNumber" IS NOT NULL;

UPDATE "LawsuitMonitor"
   SET "modalityId" = 'djen.oab',
       parameters = jsonb_build_object('numero', "oabNumber", 'uf', "oabUf")
 WHERE mode = 'OAB_BATCH' AND "modalityId" IS NULL AND "oabNumber" IS NOT NULL;
