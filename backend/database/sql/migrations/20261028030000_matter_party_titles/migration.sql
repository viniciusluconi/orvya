BEGIN;

-- Espelho versionado de MATTER_ROLE_PAIRS (packages/shared/src/matters.ts).
CREATE FUNCTION matter_party_pole(role_name TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN translate(lower(btrim(role_name)), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') = ANY (ARRAY[
      'autor', 'acusante', 'adotante', 'agravante', 'apelante', 'comunicante', 'corrigente', 'embargante',
      'excipiente', 'exequente', 'expropriante', 'impetrante', 'impugnante', 'interpelante', 'inventariante',
      'noticiante', 'notificante', 'nunciante', 'ofendido', 'opoente', 'reclamante', 'recorrente',
      'representante', 'requerente', 'suscitante', 'autora', 'polo ativo'
    ]) THEN 'ACTIVE'
    WHEN translate(lower(btrim(role_name)), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') = ANY (ARRAY[
      'reu', 'acusado', 'adotado', 'agravado', 'apelado', 'comunicado', 'corrigido', 'embargado',
      'excepto', 'executado', 'expropriado', 'impetrado', 'impugnado', 'interpelado', 'inventariado',
      'noticiado', 'notificado', 'nunciado', 'ofensor', 'oposto', 'reclamado', 'recorrido',
      'representado', 'requerido', 'suscitado', 're', 'requerida', 'reclamada', 'executada', 'impetrada',
      'recorrida', 'apelada', 'agravada', 'polo passivo'
    ]) THEN 'PASSIVE'
    ELSE NULL
  END;
$$;

CREATE FUNCTION matter_pole_title(names TEXT[]) RETURNS TEXT
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN cardinality(names) > 0
    THEN names[1] || CASE WHEN cardinality(names) > 1 THEN ' e Outro' ELSE '' END
    ELSE NULL END;
$$;

-- O CUID preserva a ordem de cadastro das partes, inclusive após editar uma parte.
-- A função é VOLATILE para enxergar as alterações da instrução que disparou o trigger.
CREATE FUNCTION derive_matter_title(matter_id TEXT, matter_tenant_id TEXT, fallback TEXT) RETURNS TEXT
LANGUAGE sql VOLATILE AS $$
  WITH named AS (
    SELECT p."id", btrim(c."name") AS name, matter_party_pole(r."name") AS pole
    FROM "MatterParty" p
    JOIN "Contact" c ON c."id" = p."contactId" AND c."tenantId" = p."tenantId"
    LEFT JOIN "StakeholderRole" r ON r."id" = p."roleId" AND (r."tenantId" IS NULL OR r."tenantId" = p."tenantId")
    WHERE p."matterId" = matter_id AND p."tenantId" = matter_tenant_id AND btrim(c."name") <> ''
  ), poles AS (
    SELECT array_agg(name ORDER BY "id") FILTER (WHERE pole = 'ACTIVE') AS active,
      array_agg(name ORDER BY "id") FILTER (WHERE pole = 'PASSIVE') AS passive,
      array_agg(name ORDER BY "id") AS all_names
    FROM named
  )
  SELECT coalesce(nullif(concat_ws(' x ', matter_pole_title(active), matter_pole_title(passive)), ''),
    matter_pole_title(all_names), nullif(btrim(fallback), ''), 'Processo sem partes')
  FROM poles;
$$;

CREATE FUNCTION enforce_matter_title() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW."title" := derive_matter_title(NEW."id", NEW."tenantId", NEW."title");
  RETURN NEW;
END;
$$;
CREATE TRIGGER matter_derive_title BEFORE INSERT OR UPDATE OF "title" ON "Matter"
  FOR EACH ROW EXECUTE FUNCTION enforce_matter_title();

CREATE FUNCTION refresh_matter_title(matter_id TEXT, matter_tenant_id TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  previous_title TEXT;
  next_title TEXT;
BEGIN
  -- Serializa alterações concorrentes de partes do mesmo processo.
  SELECT "title" INTO previous_title FROM "Matter"
    WHERE "id" = matter_id AND "tenantId" = matter_tenant_id AND "deletedAt" IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  next_title := derive_matter_title(matter_id, matter_tenant_id, previous_title);
  IF next_title IS DISTINCT FROM previous_title THEN
    UPDATE "Matter" SET "title" = next_title, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = matter_id AND "tenantId" = matter_tenant_id;
  END IF;
END;
$$;

CREATE FUNCTION refresh_matter_title_from_party() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM refresh_matter_title(OLD."matterId", OLD."tenantId");
  ELSE
    PERFORM refresh_matter_title(NEW."matterId", NEW."tenantId");
    IF TG_OP = 'UPDATE' AND (OLD."matterId", OLD."tenantId") IS DISTINCT FROM (NEW."matterId", NEW."tenantId") THEN
      PERFORM refresh_matter_title(OLD."matterId", OLD."tenantId");
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER matter_party_refresh_title AFTER INSERT OR UPDATE OR DELETE ON "MatterParty"
  FOR EACH ROW EXECUTE FUNCTION refresh_matter_title_from_party();

CREATE FUNCTION refresh_matter_titles_from_contact() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  linked RECORD;
BEGIN
  FOR linked IN SELECT DISTINCT "matterId", "tenantId" FROM "MatterParty"
    WHERE "contactId" = NEW."id" AND "tenantId" = NEW."tenantId" ORDER BY "matterId"
  LOOP
    PERFORM refresh_matter_title(linked."matterId", linked."tenantId");
  END LOOP;
  RETURN NULL;
END;
$$;
CREATE TRIGGER contact_refresh_matter_titles AFTER UPDATE OF "name" ON "Contact"
  FOR EACH ROW WHEN (OLD."name" IS DISTINCT FROM NEW."name") EXECUTE FUNCTION refresh_matter_titles_from_contact();

CREATE FUNCTION refresh_matter_titles_from_role() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  linked RECORD;
  role_id TEXT;
BEGIN
  role_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."id" ELSE NEW."id" END;
  FOR linked IN SELECT DISTINCT "matterId", "tenantId" FROM "MatterParty" WHERE "roleId" = role_id ORDER BY "matterId"
  LOOP
    PERFORM refresh_matter_title(linked."matterId", linked."tenantId");
  END LOOP;
  RETURN NULL;
END;
$$;
CREATE TRIGGER role_refresh_matter_titles AFTER UPDATE OF "name" OR DELETE ON "StakeholderRole"
  FOR EACH ROW EXECUTE FUNCTION refresh_matter_titles_from_role();

-- Atualiza títulos existentes para todas as telas, buscas, vínculos e exportações.
UPDATE "Matter" SET "title" = derive_matter_title("id", "tenantId", "title") WHERE "deletedAt" IS NULL;

COMMIT;
