-- A prevenção de vencimentos passa a ser feita exclusivamente pelo motor contextual do chat.
UPDATE "GlobalSetting" SET value = jsonb_set(value, '{reminderBeforeDueDays}', '[]'::jsonb), "updatedAt" = CURRENT_TIMESTAMP
WHERE key = 'billing.dunning';
UPDATE "OutboundMessage" SET status = 'CANCELED', "error" = 'Lembretes preventivos centralizados no chat com validação atual do pagamento'
WHERE template = 'dunning-reminder' AND status IN ('QUEUED', 'FAILED', 'SENDING');
