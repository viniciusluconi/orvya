SET client_min_messages = warning;
-- Orvya — RLS (isolamento multi-tenant, camada de banco). Idempotente; aplicado após `prisma migrate deploy`.
-- O papel orvya_app é sujeito a RLS; orvya_admin tem BYPASSRLS (Super Admin/instalação/worker, sempre auditado).
GRANT USAGE ON SCHEMA public TO orvya_app, orvya_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO orvya_app, orvya_admin;
-- As duas sequências existentes pertencem a métricas privadas de plataforma.
-- Runtime não precisa delas nem deve inferir contagens por last_value.
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM orvya_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO orvya_admin;
-- Tabelas futuras ficam fechadas para runtime até a aplicação explícita do RLS.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM orvya_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO orvya_admin;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM orvya_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO orvya_admin;
-- tabelas de plataforma: o papel de runtime do escritório só lê o necessário
REVOKE INSERT, UPDATE, DELETE ON "Plan", "PlanPrice", "PlanAddon", "FeatureFlag", "GlobalSetting", "Court", "EconomicIndexValue", "InstallationState" FROM orvya_app;
-- Base jurídica do assistente (Captain): comum a todos os escritórios, o runtime só lê; o Super Admin grava.
REVOKE INSERT, UPDATE, DELETE ON "LegalKnowledgeVersion", "LegalKnowledgeSection" FROM orvya_app;
REVOKE ALL ON "ReconciliationRun", "ReconciliationItem", "PlatformMetricSnapshot", "WebhookEvent" FROM orvya_app;
-- Identidade, autenticação, auditoria e cobrança de plataforma usam caminhos administrativos
-- autorizados. Não são dados globais públicos e não devem ser acessíveis pelo pool de escritório.
REVOKE ALL ON "Session", "PushDevice", "PasswordResetToken", "LoginChallenge", "PendingSignup", "PhoneVerification", "SmsMessage", "UserPreference", "Subscription", "PlatformInvoice", "OutboundMessage", "GlobalSetting", "FeatureFlag", "InstallationState", "_prisma_migrations" FROM orvya_app;
REVOKE ALL ON "PlatformNews", "PlatformNotice", "PlatformNoticeDismissal" FROM orvya_app;
-- Cupons são geridos pela plataforma; o pool de runtime do escritório não tem acesso.
REVOKE ALL ON "Coupon", "CouponRedemption" FROM orvya_app;
-- Auditoria dentro de tx() deve ser atômica com a operação. Runtime pode apenas
-- acrescentar/ler eventos do escritório; eventos globais e manutenção são admin.
REVOKE UPDATE, DELETE ON "AuditLog" FROM orvya_app;
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "AuditLog";
CREATE POLICY tenant_isolation ON "AuditLog" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
REVOKE INSERT, UPDATE, DELETE ON "User", "Tenant" FROM orvya_app;
-- Identidade compartilhada não autoriza ler hash de senha, privilégios globais
-- ou lastTenantId (que revelaria o escritório usado em outra sessão).
REVOKE SELECT ON "User" FROM orvya_app;
GRANT SELECT (id, name, email, nickname, "lastLoginAt") ON "User" TO orvya_app;
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;
-- Convite pendente ou cancelado não revela nome nem último login de quem nunca aceitou.
DROP POLICY IF EXISTS tenant_isolation ON "User";
CREATE POLICY tenant_isolation ON "User" FOR SELECT USING (EXISTS (
  SELECT 1 FROM "Membership" m WHERE m."userId" = "User".id AND m."tenantId" = current_setting('app.tenant_id', true) AND (m.status = 'ACTIVE' OR m."acceptedAt" IS NOT NULL)
));
ALTER TABLE "Tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Tenant" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Tenant";
CREATE POLICY tenant_isolation ON "Tenant" FOR SELECT USING (id = current_setting('app.tenant_id', true));

ALTER TABLE "Membership" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Membership" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Membership";
CREATE POLICY tenant_isolation ON "Membership" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Team" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Team" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Team";
CREATE POLICY tenant_isolation ON "Team" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "TeamMember" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TeamMember" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "TeamMember";
CREATE POLICY tenant_isolation ON "TeamMember" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "OfficeBillingSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OfficeBillingSettings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "OfficeBillingSettings";
CREATE POLICY tenant_isolation ON "OfficeBillingSettings" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Contact" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Contact" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Contact";
CREATE POLICY tenant_isolation ON "Contact" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "ContactNotification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactNotification" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ContactNotification";
CREATE POLICY tenant_isolation ON "ContactNotification" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- Etiquetas do escritório (Configurações › Etiquetas).
ALTER TABLE "Tag" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Tag" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Tag";
CREATE POLICY tenant_isolation ON "Tag" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- Mensagens ao cliente e modelos do escritório (ficha do contato e do processo).
ALTER TABLE "MessageTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessageTemplate" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "MessageTemplate";
CREATE POLICY tenant_isolation ON "MessageTemplate" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "ContactMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactMessage" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ContactMessage";
CREATE POLICY tenant_isolation ON "ContactMessage" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "SavedView" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SavedView" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SavedView";
CREATE POLICY tenant_isolation ON "SavedView" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "SavedViewOrder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SavedViewOrder" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "SavedViewOrder";
CREATE POLICY tenant_isolation ON "SavedViewOrder" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Folder" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Folder" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Folder";
CREATE POLICY tenant_isolation ON "Folder" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Matter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Matter" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Matter";
CREATE POLICY tenant_isolation ON "Matter" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "MatterRecordCounter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MatterRecordCounter" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "MatterRecordCounter";
CREATE POLICY tenant_isolation ON "MatterRecordCounter" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "MatterParty" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MatterParty" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "MatterParty";
CREATE POLICY tenant_isolation ON "MatterParty" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "MatterInstance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MatterInstance" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "MatterInstance";
CREATE POLICY tenant_isolation ON "MatterInstance" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Movement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Movement" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Movement";
CREATE POLICY tenant_isolation ON "Movement" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Demand" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Demand" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Demand";
CREATE POLICY tenant_isolation ON "Demand" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Consultation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Consultation" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Consultation";
CREATE POLICY tenant_isolation ON "Consultation" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "ConsultationNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ConsultationNote" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ConsultationNote";
CREATE POLICY tenant_isolation ON "ConsultationNote" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "TaskList" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TaskList" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "TaskList";
CREATE POLICY tenant_isolation ON "TaskList" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Activity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Activity" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Activity";
CREATE POLICY tenant_isolation ON "Activity" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "ActivitySeries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivitySeries" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ActivitySeries";
CREATE POLICY tenant_isolation ON "ActivitySeries" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "ActivityAttachment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityAttachment" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ActivityAttachment";
CREATE POLICY tenant_isolation ON "ActivityAttachment" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "ActivityDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityDocument" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ActivityDocument";
CREATE POLICY tenant_isolation ON "ActivityDocument" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "ActivityParticipant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityParticipant" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ActivityParticipant";
CREATE POLICY tenant_isolation ON "ActivityParticipant" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));


ALTER TABLE "Comment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Comment" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Comment";
CREATE POLICY tenant_isolation ON "Comment" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- Quem segue processo ou atendimento ("Seguir").
ALTER TABLE "RecordFollower" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RecordFollower" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "RecordFollower";
CREATE POLICY tenant_isolation ON "RecordFollower" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Workflow" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Workflow" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Workflow";
CREATE POLICY tenant_isolation ON "Workflow" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "WorkflowStep" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkflowStep" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "WorkflowStep";
CREATE POLICY tenant_isolation ON "WorkflowStep" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Document" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Document" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Document";
CREATE POLICY tenant_isolation ON "Document" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "DocumentTemplate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DocumentTemplate" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "DocumentTemplate";
CREATE POLICY tenant_isolation ON "DocumentTemplate" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Honorary" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Honorary" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Honorary";
CREATE POLICY tenant_isolation ON "Honorary" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Expense" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Expense" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Expense";
CREATE POLICY tenant_isolation ON "Expense" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "FinancialAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinancialAccount" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "FinancialAccount";
CREATE POLICY tenant_isolation ON "FinancialAccount" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "FinancialCategory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinancialCategory" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "FinancialCategory";
CREATE POLICY tenant_isolation ON "FinancialCategory" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "CostCenter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CostCenter" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CostCenter";
CREATE POLICY tenant_isolation ON "CostCenter" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "FinancialEntry" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FinancialEntry" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "FinancialEntry";
CREATE POLICY tenant_isolation ON "FinancialEntry" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Transfer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Transfer" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Transfer";
CREATE POLICY tenant_isolation ON "Transfer" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Bill" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Bill" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Bill";
CREATE POLICY tenant_isolation ON "Bill" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "PublicationSearch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PublicationSearch" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "PublicationSearch";
CREATE POLICY tenant_isolation ON "PublicationSearch" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Publication" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Publication" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Publication";
CREATE POLICY tenant_isolation ON "Publication" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "LawsuitMonitor" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LawsuitMonitor" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "LawsuitMonitor";
CREATE POLICY tenant_isolation ON "LawsuitMonitor" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Alert" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Alert" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Alert";
CREATE POLICY tenant_isolation ON "Alert" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "HearingSuggestionFeedback" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "HearingSuggestionFeedback" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "HearingSuggestionFeedback";
CREATE POLICY tenant_isolation ON "HearingSuggestionFeedback" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "ProviderCustomerLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderCustomerLink" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ProviderCustomerLink";
CREATE POLICY tenant_isolation ON "ProviderCustomerLink" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "ProviderCharge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderCharge" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ProviderCharge";
CREATE POLICY tenant_isolation ON "ProviderCharge" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "ProviderStatementLine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderStatementLine" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ProviderStatementLine";
CREATE POLICY tenant_isolation ON "ProviderStatementLine" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "TenantExport" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TenantExport" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "TenantExport";
CREATE POLICY tenant_isolation ON "TenantExport" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "TenantUsageCounter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TenantUsageCounter" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "TenantUsageCounter";
CREATE POLICY tenant_isolation ON "TenantUsageCounter" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "Holiday" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Holiday" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Holiday";
DROP POLICY IF EXISTS reference_read ON "Holiday";
CREATE POLICY reference_read ON "Holiday" FOR SELECT USING ("tenantId" IS NULL OR "tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY tenant_isolation ON "Holiday" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

ALTER TABLE "StakeholderRole" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StakeholderRole" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "StakeholderRole";
DROP POLICY IF EXISTS reference_read ON "StakeholderRole";
CREATE POLICY reference_read ON "StakeholderRole" FOR SELECT USING ("tenantId" IS NULL OR "tenantId" = current_setting('app.tenant_id', true));
CREATE POLICY tenant_isolation ON "StakeholderRole" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- Busca textual (pg_trgm + unaccent) — doc 03 §5.3
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$ SELECT public.unaccent('public.unaccent', $1) $$;
CREATE INDEX IF NOT EXISTS contact_name_trgm ON "Contact" USING gin (f_unaccent(lower(name)) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS matter_title_trgm ON "Matter" USING gin (f_unaccent(lower(title)) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS activity_title_trgm ON "Activity" USING gin (f_unaccent(lower(title)) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS consultation_subject_trgm ON "Consultation" USING gin (f_unaccent(lower(subject)) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS tenant_name_trgm ON "Tenant" USING gin (f_unaccent(lower(name)) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS user_name_trgm ON "User" USING gin (f_unaccent(lower(name)) gin_trgm_ops);
GRANT EXECUTE ON FUNCTION f_unaccent(text) TO orvya_app, orvya_admin;

ALTER TABLE "ActivityTitleItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ActivityTitleItem" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ActivityTitleItem";
CREATE POLICY tenant_isolation ON "ActivityTitleItem" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- RLS não verifica FKs: o PostgreSQL verifica integridade referencial ignorando as
-- políticas. Acrescenta o escritório à chave de TODA relação declarada entre
-- tabelas de escritório. Mantém as FKs originais e suas ações CASCADE/SET NULL.
-- Restrições complementares ao schema Prisma, como os índices funcionais acima.
-- Dados cruzados preexistentes fazem esta aplicação falhar; nunca são "corrigidos"
-- silenciosamente. Aplicar após migrate deploy, com o dono do banco.
DO $$
DECLARE r record; constraint_name text;
BEGIN
  FOR r IN
    SELECT src.relname AS source, sa.attname AS field, dst.relname AS target, da.attname AS target_field
    FROM pg_constraint c
    JOIN pg_class src ON src.oid = c.conrelid
    JOIN pg_class dst ON dst.oid = c.confrelid
    JOIN pg_attribute sa ON sa.attrelid = src.oid AND sa.attnum = c.conkey[1]
    JOIN pg_attribute da ON da.attrelid = dst.oid AND da.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1
      AND src.relnamespace = 'public'::regnamespace AND dst.relnamespace = 'public'::regnamespace
      AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = src.oid AND attname = 'tenantId' AND NOT attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = dst.oid AND attname = 'tenantId' AND NOT attisdropped)
  LOOP
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I ("tenantId", %I)', r.target || '_tenant_' || r.target_field || '_key', r.target, r.target_field);
    constraint_name := r.source || '_' || r.field || '_tenant_fkey';
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = format('%I', r.source)::regclass AND conname = constraint_name) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("tenantId", %I) REFERENCES %I ("tenantId", %I) DEFERRABLE INITIALLY DEFERRED', r.source, constraint_name, r.field, r.target, r.target_field);
    END IF;
  END LOOP;
END $$;

-- Vínculos de negócio que eram apenas strings no schema. Os atores históricos
-- (createdById, invitedById etc.) são identidades globais; responsáveis e membros
-- operacionais precisam de vínculo no escritório, inclusive quando inativados.
DO $$
DECLARE r record; constraint_name text; delete_action text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('Membership', 'contactId', 'Contact', 'id', true),
    ('Matter', 'teamId', 'Team', 'id', true),
    ('Matter', 'responsibleId', 'Membership', 'userId', false),
    ('TeamMember', 'userId', 'Membership', 'userId', false),
    ('ActivityParticipant', 'userId', 'Membership', 'userId', false),
    ('Activity', 'responsibleId', 'Membership', 'userId', false),
    ('TaskList', 'ownerId', 'Membership', 'userId', false),
    ('Consultation', 'responsibleId', 'Membership', 'userId', false),
    ('Document', 'responsibleId', 'Membership', 'userId', false),
    ('Document', 'contactId', 'Contact', 'id', true),
    ('Document', 'consultationId', 'Consultation', 'id', true),
    ('Honorary', 'responsibleId', 'Membership', 'userId', false),
    ('Expense', 'responsibleId', 'Membership', 'userId', false),
    ('Transfer', 'responsibleId', 'Membership', 'userId', false),
    ('WorkflowStep', 'responsibleUserId', 'Membership', 'userId', true),
    ('FinancialAccount', 'managerContactId', 'Contact', 'id', true),
    ('Publication', 'matterId', 'Matter', 'id', true),
    ('LawsuitMonitor', 'matterId', 'Matter', 'id', true),
    ('ProviderCustomerLink', 'accountId', 'FinancialAccount', 'id', false),
    ('ProviderCustomerLink', 'contactId', 'Contact', 'id', false),
    ('ProviderCharge', 'accountId', 'FinancialAccount', 'id', false),
    ('ProviderCharge', 'contactId', 'Contact', 'id', true),
    ('ProviderStatementLine', 'accountId', 'FinancialAccount', 'id', false),
    ('Matter', 'fromConsultationId', 'Consultation', 'id', true),
    ('MatterInstance', 'parentId', 'MatterInstance', 'id', true),
    ('Movement', 'instanceId', 'MatterInstance', 'id', true),
    ('Movement', 'responsibleId', 'Membership', 'userId', true),
    ('Activity', 'recurrenceParentId', 'Activity', 'id', true),
    ('Activity', 'sourcePublicationId', 'Publication', 'id', true),
    ('Activity', 'sourceMovementId', 'Movement', 'id', true),
    ('Comment', 'matterId', 'Matter', 'id', true),
    ('Document', 'templateId', 'DocumentTemplate', 'id', true),
    ('Honorary', 'consultationId', 'Consultation', 'id', true),
    ('Expense', 'consultationId', 'Consultation', 'id', true),
    ('FinancialCategory', 'parentId', 'FinancialCategory', 'id', true),
    ('FinancialEntry', 'transferId', 'Transfer', 'id', true),
    ('FinancialEntry', 'billId', 'Bill', 'id', true),
    ('Transfer', 'fromAccountId', 'FinancialAccount', 'id', false),
    ('Transfer', 'toAccountId', 'FinancialAccount', 'id', false),
    ('Bill', 'entryId', 'FinancialEntry', 'id', true),
    ('Publication', 'searchId', 'PublicationSearch', 'id', true),
    ('Alert', 'userId', 'Membership', 'userId', false),
    ('HearingSuggestionFeedback', 'movementId', 'Movement', 'id', true),
    ('HearingSuggestionFeedback', 'userId', 'Membership', 'userId', true),
    ('WebhookEvent', 'accountId', 'FinancialAccount', 'id', true)
  ) AS refs(source, field, target, target_field, nullable)
  LOOP
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I ("tenantId", %I)', r.target || '_tenant_' || r.target_field || '_key', r.target, r.target_field);
    constraint_name := r.source || '_' || r.field || '_tenant_fkey';
    delete_action := CASE WHEN r.nullable THEN format(' ON DELETE SET NULL (%I)', r.field) ELSE '' END;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = format('%I', r.source)::regclass AND conname = constraint_name) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("tenantId", %I) REFERENCES %I ("tenantId", %I)%s DEFERRABLE INITIALLY DEFERRED', r.source, constraint_name, r.field, r.target, r.target_field, delete_action);
    END IF;
  END LOOP;
END $$;

-- Arrays de IDs e referências mistas não admitem FK composta convencional.
-- Triggers diferíveis validam o estado final e bloqueiam o alvo até o commit,
-- incluindo escritas SQL/admin e reatribuição/exclusão concorrente do alvo.
-- SECURITY DEFINER é restrito a integridade referencial (como uma FK nativa):
-- não retorna dados, usa schema fixo, nomes vindos somente dos triggers e erro
-- idêntico para ID ausente/alheio. Não concede acesso às tabelas ao runtime.
CREATE OR REPLACE FUNCTION public.check_tenant_references(source_tenant text, refs text[], target_table text, target_key text, allow_global boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE ref text; present integer;
BEGIN
  -- Triggers SQL não possuem o crosscheck de snapshots das FKs nativas.
  -- Recusa snapshots fixos para não aceitar write skew com exclusões concorrentes.
  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'Referências de escritório exigem READ COMMITTED' USING ERRCODE = '23503';
  END IF;
  FOR ref IN SELECT DISTINCT unnest(refs) LOOP
    present := NULL;
    EXECUTE format('SELECT 1 FROM public.%I WHERE %I = $1 AND ("tenantId" = $2 OR ($3 AND "tenantId" IS NULL)) FOR KEY SHARE', target_table, target_key)
      INTO present USING ref, source_tenant, allow_global;
    IF present IS NULL THEN
      RAISE EXCEPTION 'Referência inexistente ou fora do escritório' USING ERRCODE = '23503';
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.check_tenant_references(text,text[],text,text,boolean) FROM PUBLIC, orvya_app, orvya_admin;

CREATE OR REPLACE FUNCTION public.enforce_tenant_references()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE current_row jsonb; refs text[];
BEGIN
  -- Verifica o estado final, permitindo corrigir/desvincular/excluir na mesma tx.
  EXECUTE format('SELECT to_jsonb(s) FROM public.%I s WHERE id = $1', TG_TABLE_NAME) INTO current_row USING NEW.id;
  IF current_row IS NULL THEN RETURN NULL; END IF;
  IF TG_ARGV[4]::boolean THEN
    SELECT array_agg(value) INTO refs FROM jsonb_array_elements_text(coalesce(nullif(current_row -> TG_ARGV[0], 'null'::jsonb), '[]'::jsonb));
  ELSE
    refs := array_remove(ARRAY[current_row ->> TG_ARGV[0]], NULL);
  END IF;
  PERFORM public.check_tenant_references(current_row ->> 'tenantId', refs, TG_ARGV[1], TG_ARGV[2], TG_ARGV[3]::boolean);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.enforce_tenant_references() FROM PUBLIC, orvya_app, orvya_admin;

CREATE OR REPLACE FUNCTION public.restrict_tenant_reference_target()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE invalid boolean; old_row jsonb := to_jsonb(OLD); predicate text;
BEGIN
  IF TG_OP = 'UPDATE' AND old_row -> TG_ARGV[2] = to_jsonb(NEW) -> TG_ARGV[2]
    AND old_row -> 'tenantId' IS NOT DISTINCT FROM to_jsonb(NEW) -> 'tenantId' THEN RETURN NULL; END IF;
  IF current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'Referências de escritório exigem READ COMMITTED' USING ERRCODE = '23503';
  END IF;
  predicate := CASE WHEN TG_ARGV[4]::boolean THEN format('$1 = ANY(s.%I)', TG_ARGV[1]) ELSE format('s.%I = $1', TG_ARGV[1]) END;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I s WHERE %s AND NOT EXISTS
    (SELECT 1 FROM public.%I t WHERE t.%I = $1 AND (t."tenantId" = s."tenantId" OR ($2 AND t."tenantId" IS NULL))))',
    TG_ARGV[0], predicate, TG_TABLE_NAME, TG_ARGV[2]) INTO invalid USING old_row ->> TG_ARGV[2], TG_ARGV[3]::boolean;
  IF invalid THEN RAISE EXCEPTION 'Referência inexistente ou fora do escritório' USING ERRCODE = '23503'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.restrict_tenant_reference_target() FROM PUBLIC, orvya_app, orvya_admin;

DO $$
DECLARE r record; row record; trigger_name text; expression text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('Consultation', 'clientIds', 'Contact', 'id', false, true),
    ('Comment', 'mentions', 'Membership', 'userId', false, true),
    ('PublicationSearch', 'recipientIds', 'Membership', 'userId', false, true),
    ('MatterParty', 'roleId', 'StakeholderRole', 'id', true, false),
    ('DebtCalculation', 'matterId', 'Matter', 'id', false, false),
    ('DebtCalculation', 'contactId', 'Contact', 'id', false, false),
    ('RgpsCalculation', 'matterId', 'Matter', 'id', false, false),
    ('RgpsCalculation', 'contactId', 'Contact', 'id', false, false),
    ('StakeholderRole', 'oppositeId', 'StakeholderRole', 'id', true, false)
  ) AS refs(source, field, target, target_key, allow_global, is_array)
  LOOP
    -- tenantId integra uma chave do alvo: mudá-lo conflita com FOR KEY SHARE.
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON public.%I ("tenantId", %I)', r.target || '_tenant_' || r.target_key || '_key', r.target, r.target_key);
    trigger_name := r.source || '_' || r.field || '_tenant_check';
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', trigger_name, r.source);
    EXECUTE format('CREATE CONSTRAINT TRIGGER %I AFTER INSERT OR UPDATE ON public.%I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.enforce_tenant_references(%L,%L,%L,%L,%L)',
      trigger_name, r.source, r.field, r.target, r.target_key, r.allow_global, r.is_array);
    trigger_name := r.source || '_' || r.field || '_tenant_restrict';
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', trigger_name, r.target);
    EXECUTE format('CREATE CONSTRAINT TRIGGER %I AFTER DELETE OR UPDATE ON public.%I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.restrict_tenant_reference_target(%L,%L,%L,%L,%L)',
      trigger_name, r.target, r.source, r.field, r.target_key, r.allow_global, r.is_array);
    -- Recusa dados preexistentes inválidos; instalação não os modifica.
    expression := CASE WHEN r.is_array THEN format('%I', r.field) ELSE format('array_remove(ARRAY[%I],NULL)', r.field) END;
    FOR row IN EXECUTE format('SELECT "tenantId" AS tenant, %s AS ids FROM public.%I', expression, r.source) LOOP
      PERFORM public.check_tenant_references(row.tenant, row.ids, r.target, r.target_key, r.allow_global);
    END LOOP;
  END LOOP;
END $$;

-- Chaves S3 são referências a objetos, não texto livre: o prefixo precisa
-- corresponder ao escritório da linha, inclusive em escritas administrativas.
-- Fotos de User são globais e deliberadamente não recebem esta restrição.
CREATE OR REPLACE FUNCTION public.tenant_storage_keys_match(tenant text, keys text[], namespace text)
RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT tenant IS NOT NULL AND namespace IN ('tenants','exports') AND coalesce(bool_and(
    key IS NOT NULL AND starts_with(key, namespace || '/' || tenant || '/')
    AND key !~ '(^|/)[.]{1,2}(/|$)' AND position(chr(92) IN key) = 0
  ), true) FROM unnest(keys) AS key
$$;
REVOKE ALL ON FUNCTION public.tenant_storage_keys_match(text,text[],text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tenant_storage_keys_match(text,text[],text) TO orvya_app, orvya_admin;

DO $$
DECLARE r record; constraint_name text; expression text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('Document', 'storageKey', false, 'tenants'),
    ('DocumentTemplate', 'storageKey', false, 'tenants'),
    ('Contact', 'photoKey', false, 'tenants'),
    ('Expense', 'attachmentKeys', true, 'tenants'),
    ('TenantExport', 'fileKey', false, 'exports')
  ) AS refs(source, field, is_array, namespace)
  LOOP
    constraint_name := r.source || '_' || r.field || '_tenant_check';
    expression := CASE WHEN r.is_array THEN format('%I',r.field) ELSE format('array_remove(ARRAY[%I],NULL)',r.field) END;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = format('public.%I', r.source)::regclass AND conname = constraint_name) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (public.tenant_storage_keys_match("tenantId", %s, %L))', r.source, constraint_name, expression, r.namespace);
    END IF;
  END LOOP;
END $$;

-- Mesma regra em colunas com dados de produção: a restrição só entra quando a conferência não acha
-- violação, para uma linha antiga não impedir o boot. Enquanto houver, repete a conferência e avisa.
-- NO FORCE: sem BYPASSRLS o dono veria a tabela vazia e a conferência passaria sem olhar os dados.
DO $$
DECLARE r record; constraint_name text; expression text; invalid bigint;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('ActivityAttachment', 'storageKey', false, 'tenants'),
    ('FinancialEntry', 'attachmentKeys', true, 'tenants')
  ) AS refs(source, field, is_array, namespace)
  LOOP
    constraint_name := r.source || '_' || r.field || '_tenant_check';
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = format('public.%I', r.source)::regclass AND conname = constraint_name);
    expression := CASE WHEN r.is_array THEN format('%I',r.field) ELSE format('array_remove(ARRAY[%I],NULL)',r.field) END;
    EXECUTE format('ALTER TABLE public.%I NO FORCE ROW LEVEL SECURITY', r.source);
    EXECUTE format('SELECT count(*) FROM public.%I WHERE NOT public.tenant_storage_keys_match("tenantId", %s, %L)', r.source, expression, r.namespace) INTO invalid;
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.source);
    IF invalid = 0 THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (public.tenant_storage_keys_match("tenantId", %s, %L))', r.source, constraint_name, expression, r.namespace);
    ELSE
      RAISE WARNING 'Restrição % não aplicada: % linha(s) com chave fora do escritório.', constraint_name, invalid;
    END IF;
  END LOOP;
END $$;

-- O alerta citado pelo voto pode já ter sido removido, então a FK nasce NOT VALID: vale para escritas
-- novas e só é validada quando não houver referência antiga pendente.
CREATE UNIQUE INDEX IF NOT EXISTS "Alert_tenant_id_key" ON "Alert" ("tenantId", id);
DO $$
DECLARE pending boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public."HearingSuggestionFeedback"'::regclass AND conname = 'HearingSuggestionFeedback_alertId_tenant_fkey') THEN
    ALTER TABLE "HearingSuggestionFeedback" ADD CONSTRAINT "HearingSuggestionFeedback_alertId_tenant_fkey" FOREIGN KEY ("tenantId", "alertId") REFERENCES "Alert" ("tenantId", id) ON DELETE SET NULL ("alertId") DEFERRABLE INITIALLY DEFERRED NOT VALID;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public."HearingSuggestionFeedback"'::regclass AND conname = 'HearingSuggestionFeedback_alertId_tenant_fkey' AND NOT convalidated) THEN
    ALTER TABLE "HearingSuggestionFeedback" NO FORCE ROW LEVEL SECURITY;
    ALTER TABLE "Alert" NO FORCE ROW LEVEL SECURITY;
    SELECT EXISTS (SELECT 1 FROM "HearingSuggestionFeedback" f WHERE f."alertId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Alert" a WHERE a."tenantId" = f."tenantId" AND a.id = f."alertId")) INTO pending;
    ALTER TABLE "HearingSuggestionFeedback" FORCE ROW LEVEL SECURITY;
    ALTER TABLE "Alert" FORCE ROW LEVEL SECURITY;
    IF NOT pending THEN
      ALTER TABLE "HearingSuggestionFeedback" VALIDATE CONSTRAINT "HearingSuggestionFeedback_alertId_tenant_fkey";
    END IF;
  END IF;
END $$;

-- Andamentos podem ser excluídos e o alerta conserva o histórico, então o array admite ID ausente e não
-- usa as referências restritivas acima. A garantia é não apontar para andamento de outro escritório.
CREATE OR REPLACE FUNCTION public.enforce_alert_movements_tenant()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."Movement" m WHERE m.id = ANY(NEW."movementIds") AND m."tenantId" IS DISTINCT FROM NEW."tenantId") THEN
    RAISE EXCEPTION 'Referência inexistente ou fora do escritório' USING ERRCODE = '23503';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.enforce_alert_movements_tenant() FROM PUBLIC, orvya_app, orvya_admin;
DROP TRIGGER IF EXISTS "Alert_movementIds_tenant_check" ON "Alert";
CREATE CONSTRAINT TRIGGER "Alert_movementIds_tenant_check" AFTER INSERT OR UPDATE OF "movementIds" ON "Alert" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.enforce_alert_movements_tenant();

-- Calculation reference data is read-only for tenant runtime.
REVOKE INSERT, UPDATE, DELETE ON "IndexSource", "MonetaryIndex", "MonetaryIndexDependency", "MonetaryIndexValue", "CurrencyReform" FROM orvya_app;
REVOKE ALL ON "IndexSyncJob", "MonetaryIndexValueHistory", "CalculationSyncState" FROM orvya_app;
ALTER TABLE "DebtCalculation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DebtCalculation" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "DebtCalculation";
CREATE POLICY tenant_isolation ON "DebtCalculation" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "DebtCalculationItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DebtCalculationItem" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "DebtCalculationItem";
CREATE POLICY tenant_isolation ON "DebtCalculationItem" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "DebtCalculationResult" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DebtCalculationResult" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "DebtCalculationResult";
CREATE POLICY tenant_isolation ON "DebtCalculationResult" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
REVOKE UPDATE ON "DebtCalculationResult" FROM orvya_app;

-- Cálculos previdenciários (RGPS) pela Fábrica de Cálculos, por escritório; o job grava no contexto do escritório.
ALTER TABLE "RgpsCalculation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RgpsCalculation" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "RgpsCalculation";
CREATE POLICY tenant_isolation ON "RgpsCalculation" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- Integração ODSign: conexão da conta (segredos cifrados) e espelho dos envelopes, por escritório.
ALTER TABLE "OdsignConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OdsignConnection" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "OdsignConnection";
CREATE POLICY tenant_isolation ON "OdsignConnection" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "OdsignEnvelope" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OdsignEnvelope" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "OdsignEnvelope";
CREATE POLICY tenant_isolation ON "OdsignEnvelope" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "OdsignOauthAttempt" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OdsignOauthAttempt" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "OdsignOauthAttempt";
CREATE POLICY tenant_isolation ON "OdsignOauthAttempt" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- Captain no app dos escritórios: a conta de IA (segredos cifrados) e o uso, por escritório. O uso só recebe INSERT.
ALTER TABLE "CaptainAccount" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainAccount" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainAccount";
CREATE POLICY tenant_isolation ON "CaptainAccount" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainUsage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainUsage" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainUsage";
CREATE POLICY tenant_isolation ON "CaptainUsage" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
REVOKE UPDATE, DELETE ON "CaptainUsage" FROM orvya_app;
-- Chat do Captain: as conversas e as mensagens de cada pessoa, por escritório (o filtro por pessoa fica no serviço).
ALTER TABLE "CaptainChat" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainChat" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainChat";
CREATE POLICY tenant_isolation ON "CaptainChat" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainChatMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainChatMessage" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainChatMessage";
CREATE POLICY tenant_isolation ON "CaptainChatMessage" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
-- Base de conhecimento do Captain: assistentes, documentos, FAQs (com o embedding) e cenários, por escritório.
ALTER TABLE "CaptainAssistant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainAssistant" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainAssistant";
CREATE POLICY tenant_isolation ON "CaptainAssistant" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainDocument" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainDocument";
CREATE POLICY tenant_isolation ON "CaptainDocument" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainResponse" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainResponse" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainResponse";
CREATE POLICY tenant_isolation ON "CaptainResponse" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainPublicationTriage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainPublicationTriage" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainPublicationTriage";
CREATE POLICY tenant_isolation ON "CaptainPublicationTriage" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
-- Insights do cliente pelo Captain (por pessoa).
ALTER TABLE "CaptainContactInsight" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainContactInsight" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainContactInsight";
CREATE POLICY tenant_isolation ON "CaptainContactInsight" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainScenario" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainScenario" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainScenario";
CREATE POLICY tenant_isolation ON "CaptainScenario" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
-- Ferramentas do Captain e execuções retomáveis: ferramentas próprias, servidores MCP e as chamadas que esperam
-- confirmação, por escritório.
ALTER TABLE "CaptainCustomTool" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainCustomTool" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainCustomTool";
CREATE POLICY tenant_isolation ON "CaptainCustomTool" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainMcpServer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainMcpServer" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainMcpServer";
CREATE POLICY tenant_isolation ON "CaptainMcpServer" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainMcpTool" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainMcpTool" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainMcpTool";
CREATE POLICY tenant_isolation ON "CaptainMcpTool" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainRun" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainRun";
CREATE POLICY tenant_isolation ON "CaptainRun" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "CaptainToolCall" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "CaptainToolCall" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "CaptainToolCall";
CREATE POLICY tenant_isolation ON "CaptainToolCall" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- Origem do escritório (medição sem cookie): UTM, cliques de anúncio, códigos e marcos do funil, por escritório.
ALTER TABLE "TenantAttribution" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TenantAttribution" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "TenantAttribution";
CREATE POLICY tenant_isolation ON "TenantAttribution" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
-- Saída de conversões para as plataformas de anúncio (desligada por padrão), por escritório.
ALTER TABLE "MarketingConversion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MarketingConversion" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "MarketingConversion";
CREATE POLICY tenant_isolation ON "MarketingConversion" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

-- PostgreSQL gerenciado: acesso administrativo por política específica do papel,
-- sem exigir BYPASSRLS. O papel de runtime continua sujeito ao isolamento.
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS platform_admin_access ON public.%I', item.relname);
    EXECUTE format('CREATE POLICY platform_admin_access ON public.%I TO orvya_admin USING (true) WITH CHECK (true)', item.relname);
  END LOOP;
END
$$;

-- API Buscas: configuração/cache e credenciais são privados da plataforma.
REVOKE ALL ON "ApiRateState","ApiRateMetric","PublicLookupEvent","CaptchaSolve","PublicCollection","PublicCollectionUse","WorkerLease","ServiceHeartbeat","DailyListRun","QualityMetricDaily","ApiRequestLease","ProcessChangeSignal" FROM orvya_app;
ALTER TABLE "ProcessMonitoring" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProcessMonitoring" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "ProcessMonitoring";
CREATE POLICY tenant_isolation ON "ProcessMonitoring" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
ALTER TABLE "MonitoringTarget" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MonitoringTarget" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "MonitoringTarget";
CREATE POLICY tenant_isolation ON "MonitoringTarget" USING ("tenantId" = current_setting('app.tenant_id', true)) WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));
DROP POLICY IF EXISTS platform_admin_access ON "ProcessMonitoring";
CREATE POLICY platform_admin_access ON "ProcessMonitoring" TO orvya_admin USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS platform_admin_access ON "MonitoringTarget";
CREATE POLICY platform_admin_access ON "MonitoringTarget" TO orvya_admin USING (true) WITH CHECK (true);

-- Última etapa: o GRANT geral do início alcança qualquer tabela criada por migração. Tudo no schema sem RLS
-- fecha para o runtime, exceto os dados de referência somente leitura abaixo. Tabela nova de leitura global
-- entra nesta lista de propósito. REVOKE em vez de erro: esquecer um item nega acesso, não impede o boot.
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p','v','m','f') AND NOT c.relrowsecurity
      AND c.relname <> ALL (ARRAY['Plan','PlanPrice','PlanAddon','Court','EconomicIndexValue','IndexSource','MonetaryIndex','MonetaryIndexDependency','MonetaryIndexValue','CurrencyReform','LegalKnowledgeVersion','LegalKnowledgeSection'])
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM orvya_app', item.relname);
  END LOOP;
END $$;

