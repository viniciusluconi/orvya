-- Planos: a forma de pagamento passa a ser escolhida na contratação (PIX, boleto ou cartão de crédito);
-- deixa de existir "Escolher na fatura" (UNDEFINED) como preferência da assinatura.
-- Faturas já emitidas não mudam: espelham a forma remota no Asaas e continuam pagáveis.
UPDATE "Subscription" SET "billingType" = 'PIX' WHERE "billingType" = 'UNDEFINED';

UPDATE "GlobalSetting"
SET "value" = jsonb_set("value"::jsonb, '{defaultBillingType}', '"PIX"')
WHERE "key" = 'billing.general' AND "value"::jsonb ->> 'defaultBillingType' = 'UNDEFINED';
