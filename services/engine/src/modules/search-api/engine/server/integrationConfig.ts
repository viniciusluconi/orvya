import type { IntegrationKind } from './integration-kind';
import type { Prisma } from '@prisma/client';
import { Ctx } from '../../../../core/context';
import { db } from './db';
import { decryptJson, encryptJson } from './crypto';
export type IntegrationState = {
  kind: IntegrationKind;
  exists: boolean;
  enabled: boolean;
  config: Record<string, unknown>;
  secrets: Record<string, string>;
  updatedAt: Date | null;
  lastTestAt: Date | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
};
type Stored = {
  enabled?: boolean;
  config?: Record<string, unknown>;
  secretsEnc?: string | null;
  lastTestAt?: string | null;
  lastTestOk?: boolean | null;
  lastTestMessage?: string | null;
};
export const integrationKey = (kind: IntegrationKind) => `searchApi.integration.${kind}`;
function read(
  kind: IntegrationKind,
  row: { value: Prisma.JsonValue; updatedAt: Date } | null,
): IntegrationState {
  const value = (row?.value ?? {}) as Stored;
  return {
    kind,
    exists: !!row,
    enabled: value.enabled ?? kind === 'DJEN',
    config: value.config ?? {},
    secrets: value.secretsEnc ? decryptJson<Record<string, string>>(value.secretsEnc) : {},
    updatedAt: row?.updatedAt ?? null,
    lastTestAt: value.lastTestAt ? new Date(value.lastTestAt) : null,
    lastTestOk: value.lastTestOk ?? null,
    lastTestMessage: value.lastTestMessage ?? null,
  };
}
export async function getIntegration(kind: IntegrationKind, _options: { fresh?: boolean } = {}) {
  return read(kind, await db.globalSetting.findUnique({ where: { key: integrationKey(kind) } }));
}

export type IntegrationUpdate = {
  enabled?: boolean;
  config?: Record<string, unknown>;
  secrets?: Record<string, string | undefined> | null;
  removeSecrets?: string[];
  resetConfig?: boolean;
  resetTest?: boolean;
  credentialKeys?: string[];
};
export async function saveIntegration(kind: IntegrationKind, update: IntegrationUpdate) {
  const key = integrationKey(kind);
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const row = await tx.globalSetting.findUnique({ where: { key } });
    const current = read(kind, row);
    const config = { ...(update.resetConfig ? {} : current.config), ...(update.config ?? {}) };
    const secrets = update.secrets === null ? {} : { ...current.secrets };
    for (const [k, v] of Object.entries(update.secrets ?? {})) if (v?.trim()) secrets[k] = v.trim();
    for (const k of update.removeSecrets ?? []) delete secrets[k];
    if (
      update.credentialKeys?.some(
        (k) =>
          JSON.stringify(current.secrets[k] ?? current.config[k] ?? null) !==
          JSON.stringify(secrets[k] ?? config[k] ?? null),
      )
    )
      config.credentialsChangedAt = new Date().toISOString();
    const previous = (row?.value ?? {}) as Stored;
    const value = {
      ...previous,
      ...(update.resetTest ? { lastTestAt: null, lastTestOk: null, lastTestMessage: null } : {}),
      enabled: update.enabled ?? current.enabled,
      config,
      secretsEnc: Object.keys(secrets).length ? encryptJson(secrets) : null,
    } as Prisma.InputJsonValue;
    await tx.globalSetting.upsert({
      where: { key },
      create: { key, value, updatedBy: Ctx.get().userId },
      update: { value, updatedBy: Ctx.get().userId },
    });
  });
  return getIntegration(kind);
}
export async function clearIntegration(kind: IntegrationKind) {
  await saveIntegration(kind, {
    enabled: false,
    secrets: null,
    resetConfig: true,
    resetTest: true,
    config: { credentialsChangedAt: new Date().toISOString() },
  });
}

export async function recordIntegrationTest(kind: IntegrationKind, ok: boolean, message: string) {
  const key = integrationKey(kind);
  await db.$executeRaw`INSERT INTO "GlobalSetting" ("key", "value", "updatedAt") VALUES (${key}, jsonb_build_object('lastTestAt', ${new Date().toISOString()}::text, 'lastTestOk', ${ok}, 'lastTestMessage', ${message}::text), now()) ON CONFLICT ("key") DO UPDATE SET "value" = "GlobalSetting"."value" || EXCLUDED."value", "updatedAt" = now()`;
}
