// Gera packages/shared/src/schemas/ops.ts = cabeçalho (schemas Zod) + espelho de src/spec.ts sem exports soltos.
// Uso: node apps/ops-agent/scripts/sync-shared.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const head = readFileSync(join(here, 'ops-schemas.head.ts'), 'utf8');
const spec = readFileSync(join(here, '..', 'src', 'spec.ts'), 'utf8')
  .replace(/^export (function|const|interface|type) /gm, '$1 ');
const tail = `
/** Validador de specs Docker (espelho do agente — doc 06 §C.2). */
export const DockerSpec = { validateContainerSpec, validateCompose, parseImage, parseBytes, normalizePath, toEngineCreate, containerView, isProtectedVolume, isProtectedNetwork, hasPlatformLabels, NAME_RE, PROJECT_RE, ENV_KEY_RE, FORBIDDEN_BIND, PROTECTED_PROJECTS, PROTECTED_NETWORKS };
export type DockerViolation = Violation;
export type DockerContainerSpec = ContainerSpec;
export type DockerSpecContext = SpecContext;
export type DockerComposeResult = ComposeResult;
`;
const out = `${head}\n// ============================================================================================\n// GERADO a partir de apps/ops-agent/src/spec.ts — não edite à mão.\n// ============================================================================================\n${spec}${tail}`;
writeFileSync(join(here, '..', '..', '..', 'packages', 'shared', 'src', 'schemas', 'ops.ts'), out);
console.log('packages/shared/src/schemas/ops.ts atualizado');
