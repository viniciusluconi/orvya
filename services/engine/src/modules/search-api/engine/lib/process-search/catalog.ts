import { CNJ_INVALID_MESSAGE, isValidCnjNumber } from "../cnj";
import { REQUIRED_MESSAGE } from "../schemas/common";
import { onlyDigits } from "../text";

/**
 * Catálogo de modalidades da Consulta processual (18/10/2026), compartilhado pela tela, pelas rotas
 * e pelo worker. Cada modalidade é uma forma de pesquisar: um conector de tribunal numa instância
 * (só essa fonte, sem fallback), o JUS.BR pelo número, o STF por classe e número ou o lote por OAB
 * pelo Comunica/DJEN. Ela traz os campos do formulário (o schema, validado aqui e de novo no
 * servidor), os avisos e, calculada no servidor, a disponibilidade. O catálogo nasce dos conectores
 * próprios do Orvya (`src/server/process-search/catalog.ts`); nenhuma credencial é pedida na tela
 * (as contas dos tribunais são da plataforma, configuradas no painel).
 */

export type ModalitySource = "COURT" | "JUSBR" | "STF" | "OAB";
export type ModalityGrade = "G1" | "G2" | "TR" | "SUP";
export type ModalitySegment = "NATIONAL" | "STATE" | "FEDERAL" | "LABOR" | "SUPERIOR";

/**
 * Números CNJ aceitos pela modalidade: `J.TR` sem o ponto ("816"), segmentos (`J`, nos tribunais
 * superiores e no conselho, que recebem os recursos com o número da origem), começos da origem
 * (`OOOO`), origens recusadas ("0000" no 1º grau) e a regra do primeiro dígito da sequência (o
 * eproc e o Projudi do TJPR dividem o mesmo `J.TR`). Vale se alguma regra casar.
 */
export type CnjAccept = {
  jtr?: string[];
  segments?: string[];
  origins?: string[];
  excludeOrigins?: string[];
  firstDigit?: { equals?: string; not?: string };
};

export type ModalityField =
  | {
      name: string;
      label: string;
      type: "cnj";
      required: true;
      /** Números aceitos; vazio, qualquer número CNJ válido. */
      accepts?: CnjAccept[];
      /** Mensagem do número válido de outro tribunal, instância ou sistema. */
      acceptsMessage?: string;
      hint?: string;
    }
  | {
      name: string;
      label: string;
      type: "text";
      required: boolean;
      /** Expressão aplicada ao valor normalizado (sem espaços; em maiúsculas com `uppercase`). */
      pattern: string;
      patternMessage: string;
      maxLength: number;
      inputMode?: "numeric" | "text";
      placeholder?: string;
      uppercase?: boolean;
      hint?: string;
    }
  | {
      name: string;
      label: string;
      type: "select";
      required: boolean;
      options: { value: string; label: string }[];
      default?: string;
      hint?: string;
    };

export type ModalityNoticeCode =
  | "NO_FALLBACK"
  | "SLOW"
  | "CAPABILITIES"
  | "SEALED_EXCLUDED"
  | "APPEAL_NUMBER"
  | "LEGACY_ONLY"
  | "PJE_ONLY"
  | "JUSBR_QUOTA"
  | "JUSBR_MOVEMENTS"
  | "OAB_DJEN"
  | "PLATFORM_ACCOUNT"
  | "CAPTCHA"
  | "UNAVAILABLE"
  | "UNSTABLE"
  | "NOT_TESTED";

export type ModalityNotice = {
  code: ModalityNoticeCode;
  text: string;
  tone: "info" | "warning";
};

/**
 * Disponibilidade calculada no servidor: `available` (ligada e sem falhas recentes, ou ainda sem
 * consultas para confirmar), `degraded` (instável), `unavailable` (fora do ar agora; a consulta
 * pode ser pedida e espera sozinha) e `disabled` (desligada: não aceita pedidos).
 */
export type ModalityAvailabilityState = "available" | "degraded" | "unavailable" | "disabled";

export type ModalityAvailability = {
  state: ModalityAvailabilityState;
  message: string | null;
};

export type ModalityDefinition = {
  /** Estável: `<slug do conector>.<instância>` ("tjsp.g2") ou nacional ("jusbr.numero"). */
  id: string;
  /** Hash dos campos e da fonte: muda quando o formulário muda (o pedido antigo é recusado). */
  version: string;
  /** Agrupamento do seletor "Tribunal": a sigla ("TJPR", nos dois sistemas) ou "NACIONAL". */
  group: string;
  groupLabel: string;
  segment: ModalitySegment;
  /** "1º grau — eproc", "2º grau — e-SAJ", "JUS.BR pelo número CNJ". */
  label: string;
  source: ModalitySource;
  /** Conector (`PublicCourt`) das modalidades de tribunal. */
  court: string | null;
  grade: ModalityGrade | null;
  systems: string[];
  fields: ModalityField[];
  /**
   * Números que a consulta automática pelo número traz a esta modalidade, quando diferem dos aceitos
   * (o tribunal superior aceita os recursos, mas a rota automática é só da ação originária).
   */
  routes?: CnjAccept[];
  notices: ModalityNotice[];
};

export type Modality = ModalityDefinition & { availability: ModalityAvailability };

export type ProcessSearchCatalog = {
  version: string;
  checkedAt: string;
  modalities: Modality[];
};

export const MODALITY_ID_PATTERN = /^[a-z0-9-]+\.[a-z0-9-]+$/;
export const MODALITY_VALUE_MAX = 120;

/** O número (20 dígitos) casa com alguma regra de `accepts` (sem regras, qualquer número). */
export function cnjAccepted(digits: string, accepts: CnjAccept[] | undefined): boolean {
  if (!accepts?.length) return true;
  const jtr = digits.slice(13, 16);
  const origin = digits.slice(16);
  const first = digits[0];
  return accepts.some(
    (rule) =>
      (!rule.jtr || rule.jtr.includes(jtr)) &&
      (!rule.segments || rule.segments.includes(digits[13])) &&
      (!rule.origins || rule.origins.some((prefix) => origin.startsWith(prefix))) &&
      !rule.excludeOrigins?.some((prefix) => origin.startsWith(prefix)) &&
      (rule.firstDigit?.equals === undefined || first === rule.firstDigit.equals) &&
      (rule.firstDigit?.not === undefined || first !== rule.firstDigit.not),
  );
}

/** Valor do campo de texto como a modalidade o recebe (sem espaços; maiúsculas quando pedido). */
function normalizeText(field: Extract<ModalityField, { type: "text" }>, raw: string): string {
  const compact = raw.replace(/\s+/g, "");
  return field.uppercase ? compact.toUpperCase().replace(/[./-]/g, "") : compact;
}

export type ModalityValidation =
  | { ok: true; values: Record<string, string> }
  | { ok: false; fields: Record<string, string> };

/**
 * Confere os parâmetros pelo schema da modalidade, na tela e no servidor: obrigatórios, número CNJ
 * (dígito verificador e tribunal/instância/sistema da modalidade), expressão dos campos de texto e
 * opções dos seletores. Campo desconhecido é recusado. Devolve os valores normalizados (CNJ em 20
 * dígitos) ou a mensagem de cada campo.
 */
export function validateModalityParameters(
  modality: Pick<ModalityDefinition, "fields">,
  input: Record<string, unknown>,
): ModalityValidation {
  const values: Record<string, string> = {};
  const errors: Record<string, string> = {};
  const known = new Set(modality.fields.map((field) => field.name));
  for (const key of Object.keys(input))
    if (!known.has(key)) errors[key] = "Campo não aceito nesta modalidade.";
  for (const field of modality.fields) {
    const value = input[field.name];
    const raw = typeof value === "string" ? value.trim() : "";
    if (!raw) {
      if (field.type === "select" && field.default !== undefined) values[field.name] = field.default;
      else if (field.required) errors[field.name] = REQUIRED_MESSAGE;
      continue;
    }
    if (raw.length > MODALITY_VALUE_MAX) {
      errors[field.name] = "Valor longo demais.";
      continue;
    }
    if (field.type === "cnj") {
      const digits = onlyDigits(raw);
      if (digits.length !== 20 || !isValidCnjNumber(digits)) errors[field.name] = CNJ_INVALID_MESSAGE;
      else if (!cnjAccepted(digits, field.accepts))
        errors[field.name] = field.acceptsMessage ?? "Este número não é desta modalidade.";
      else values[field.name] = digits;
    } else if (field.type === "text") {
      const normalized = normalizeText(field, raw);
      if (normalized.length > field.maxLength || !new RegExp(field.pattern).test(normalized))
        errors[field.name] = field.patternMessage;
      else values[field.name] = normalized;
    } else if (!field.options.some((option) => option.value === raw)) {
      errors[field.name] = "Escolha uma das opções.";
    } else values[field.name] = raw;
  }
  return Object.keys(errors).length ? { ok: false, fields: errors } : { ok: true, values };
}

