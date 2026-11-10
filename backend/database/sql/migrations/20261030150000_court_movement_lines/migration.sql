-- Andamentos automáticos já gravados como `<p>texto</p>` passam ao formato de `courtMovementHtml`
-- (automatic-movements.ts): título em negrito, uma linha por trecho e "Movimentado por:" em linha própria.
-- O texto já está escapado (sem "<"), então só linhas desse formato antigo são tocadas; reexecutar não altera nada.
WITH old AS (
  SELECT "id", ARRAY(
    SELECT l FROM (
      SELECT regexp_replace(part, '^\s+|\s+$', '', 'g') AS l, n
      FROM regexp_split_to_table(
        regexp_replace(substr("contentHtml", 4, length("contentHtml") - 7), '\s+(?=Movimentado por:)', E'\n', 'g'),
        E'\r?\n'
      ) WITH ORDINALITY AS t(part, n)
    ) s WHERE l <> '' ORDER BY n
  ) AS lines
  FROM "Movement"
  WHERE "source" = 'AUTOMATIC' AND "contentHtml" ~ '^<p>[^<]*</p>$'
)
UPDATE "Movement" m
SET "contentHtml" = '<p><strong>' || old.lines[1] || '</strong>'
  || CASE WHEN cardinality(old.lines) > 1 THEN '<br>' || array_to_string(old.lines[2:], '<br>') ELSE '' END
  || '</p>'
FROM old
WHERE m."id" = old."id" AND cardinality(old.lines) > 0;
