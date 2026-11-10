-- FKs simples (uma coluna) de tabela com tenantId para tabela com tenantId sem FK composta (tenantId, col) equivalente.
WITH fk AS (
  SELECT c.conrelid::regclass::text AS src, c.confrelid::regclass::text AS dst,
         array_agg(a.attname ORDER BY k.ord) AS cols
  FROM pg_constraint c
  CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY k(attnum, ord)
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
  WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
  GROUP BY c.oid, c.conrelid, c.confrelid
), tcols AS (
  SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='tenantId'
)
SELECT f.src, f.cols[1] AS col, f.dst
FROM fk f
WHERE array_length(f.cols,1)=1
  AND f.cols[1] <> 'tenantId'
  AND trim(both '"' from f.src) IN (SELECT table_name FROM tcols)
  AND trim(both '"' from f.dst) IN (SELECT table_name FROM tcols)
  AND NOT EXISTS (SELECT 1 FROM fk g WHERE g.src=f.src AND g.dst=f.dst AND array_length(g.cols,1)=2 AND 'tenantId'=ANY(g.cols) AND f.cols[1]=ANY(g.cols))
ORDER BY 1,2;
