-- E-mail de novo andamento passa a ser opcional: desliga para todos os usuários existentes.
-- Quem quiser volta a ativar no perfil. A notificação na área do aplicativo não muda.
UPDATE "UserPreference"
SET "notificationPrefs" = "notificationPrefs" || jsonb_build_object(
  'email',
  CASE WHEN jsonb_typeof("notificationPrefs"->'email') = 'object' THEN "notificationPrefs"->'email' ELSE '{}'::jsonb END || '{"movements": false}'::jsonb
)
WHERE jsonb_typeof("notificationPrefs") = 'object'
  AND "notificationPrefs" #> '{email,movements}' IS DISTINCT FROM 'false'::jsonb;
