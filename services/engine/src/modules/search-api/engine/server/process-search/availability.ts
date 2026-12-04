import type { PublicCourt } from "@prisma/client";
import type {
  Modality,
  ModalityAvailability,
  ModalityDefinition,
  ModalityNotice,
  ProcessSearchCatalog,
} from "../../lib/process-search/catalog";
import { getIntegration } from "../integrationConfig";
import { getJusbrConfig } from "../jusbr/config";
import { processSingleton } from "../lru";
import { getPublicCourtConfig } from "../publicCourts/config";
import { isAccountCourt } from "../publicCourts/courtAccount";
import { gradeProfiles, PUBLIC_COURT_DEFS, PUBLIC_COURTS } from "../publicCourts/courts";
import { courtStatusFrom, recentStatusEvents } from "../publicCourts/events";
import { courtLimiterState } from "../publicCourts/limiter";
import { CATALOG_VERSION, modalityById, PROCESS_SEARCH_MODALITIES } from "./catalog";

/**
 * Disponibilidade das modalidades da Consulta processual, calculada no servidor e guardada por
 * 60 s (o catálogo é o mesmo para todos os escritórios): o conector ligado (e o 2º grau, nas
 * modalidades de recurso), a situação das consultas recentes pela mesma regra do painel
 * (`courtStatusFrom`), a conta da plataforma, o CAPTCHA sem resolução automática e o JUS.BR. A
 * modalidade desligada não aceita pedidos; a fora do ar aceita e a consulta espera sozinha.
 */

const TTL_MS = 60_000;

type CourtState = {
  enabled: boolean;
  appellate: boolean;
  account: boolean;
  captcha: boolean;
  status: ReturnType<typeof courtStatusFrom>;
  /** Circuito aberto no serviço do 2º grau (`PUBLIC_<TRIBUNAL>_G2`). */
  appellateCircuit: boolean;
};

type Snapshot = { at: number; courts: Map<PublicCourt, CourtState>; jusbr: boolean; djen: boolean };

const cache = processSingleton("process-search-availability", () => ({
  current: null as Snapshot | null,
  pending: null as Promise<Snapshot> | null,
}));

async function courtState(court: PublicCourt): Promise<CourtState> {
  const def = PUBLIC_COURT_DEFS[court];
  const appellateService = gradeProfiles(court, "G2")[0]?.service;
  // Leitura atual do banco: a disponibilidade já fica guardada por 60 s.
  const [config, integration, events, limiter, appellateLimiter] = await Promise.all([
    getPublicCourtConfig(court, { fresh: true }),
    getIntegration(def.integration, { fresh: true }),
    recentStatusEvents(court),
    courtLimiterState(court),
    appellateService && appellateService !== def.service ? courtLimiterState(court, appellateService) : null,
  ]);
  const captchaKind = typeof integration.config.captchaKind === "string" ? integration.config.captchaKind : "";
  return {
    // TRT só pelo JUS.BR (`jusbrOnly`): o conector não lê; a modalidade segue o JUS.BR.
    enabled: config.enabled && !config.jusbrOnly,
    appellate: config.appellate,
    account: isAccountCourt(court) && config.useAccount,
    captcha: Boolean(captchaKind) && !config.captchaAuto,
    status: courtStatusFrom(config.enabled && !config.jusbrOnly, events, limiter),
    appellateCircuit: Boolean(appellateLimiter?.circuitOpenUntil),
  };
}

async function load(): Promise<Snapshot> {
  const [states, jusbr, djen] = await Promise.all([
    Promise.all(PUBLIC_COURTS.map(async (court) => [court, await courtState(court)] as const)),
    getJusbrConfig().then((result) => result.enabled && !!result.account).catch(() => false),
    getIntegration("DJEN").then(result => result.enabled),
  ]);
  return { at: Date.now(), courts: new Map(states), jusbr, djen };
}

async function snapshot(): Promise<Snapshot> {
  const current = cache.current;
  if (current && Date.now() - current.at < TTL_MS) return current;
  cache.pending ??= load()
    .then((value) => (cache.current = value))
    .finally(() => {
      cache.pending = null;
    });
  return cache.pending;
}

/** Esquece a disponibilidade guardada (testes e mudanças no painel). */
export function resetModalityAvailability(): void {
  cache.current = null;
}

function courtAvailability(
  modality: ModalityDefinition,
  state: CourtState | undefined,
): { availability: ModalityAvailability; notices: ModalityNotice[] } {
  const notices: ModalityNotice[] = [];
  if (!state || !state.enabled)
    return {
      availability: {
        state: "disabled",
        message: "Consulta deste tribunal desligada no momento. Use a consulta automática pelo número.",
      },
      notices,
    };
  // Recurso (2º grau, turma recursal): também a leitura do recurso no cartão. O tribunal superior e o
  // conselho (`SUP`) leem o próprio perfil principal.
  const appeal = modality.grade !== "G1" && modality.grade !== "SUP";
  if (appeal && !state.appellate)
    return {
      availability: {
        state: "disabled",
        message: "A leitura do 2º grau deste tribunal está desligada no momento. Use a consulta pelo JUS.BR.",
      },
      notices,
    };
  if (state.account)
    notices.push({ code: "PLATFORM_ACCOUNT", tone: "info", text: "Usa a conta da plataforma neste tribunal." });
  if (state.captcha)
    notices.push({
      code: "CAPTCHA",
      tone: "warning",
      text: "O portal pede CAPTCHA e a resolução automática está desligada: a consulta pode ficar bloqueada.",
    });
  const circuit = appeal && state.appellateCircuit;
  if (circuit || state.status.status === "ERROR") {
    const message = circuit
      ? "Consultas ao 2º grau pausadas após falhas seguidas do tribunal. Elas voltam sozinhas em alguns minutos."
      : state.status.message;
    notices.push({ code: "UNAVAILABLE", tone: "warning", text: message });
    return { availability: { state: "unavailable", message }, notices };
  }
  if (state.status.status === "UNSTABLE") {
    notices.push({ code: "UNSTABLE", tone: "warning", text: state.status.message });
    return { availability: { state: "degraded", message: state.status.message }, notices };
  }
  if (state.status.status === "UNVERIFIED")
    notices.push({
      code: "NOT_TESTED",
      tone: "info",
      text: "Ainda sem consultas recentes para confirmar o funcionamento.",
    });
  return { availability: { state: "available", message: null }, notices };
}

function withAvailability(modality: ModalityDefinition, current: Snapshot): Modality {
  if (modality.source === "COURT") {
    const { availability, notices } = courtAvailability(
      modality,
      current.courts.get(modality.court as PublicCourt),
    );
    return { ...modality, notices: [...modality.notices, ...notices], availability };
  }
  if (modality.source === "OAB" && !current.djen) return { ...modality, availability: { state: "disabled", message: "A consulta por OAB no DJEN está desativada." } };
  if (modality.source === "JUSBR" || modality.source === "STF") {
    if (!current.jusbr) {
      const message = "Consulta pelo JUS.BR indisponível no momento.";
      return {
        ...modality,
        notices: [...modality.notices, { code: "UNAVAILABLE", tone: "warning", text: message }],
        availability: { state: "unavailable", message },
      };
    }
  }
  return { ...modality, availability: { state: "available", message: null } };
}

/** `GET /api/process-lookups/catalog`: as modalidades com a disponibilidade de agora. */
export async function processSearchCatalog(): Promise<ProcessSearchCatalog> {
  const current = await snapshot();
  return {
    version: CATALOG_VERSION,
    checkedAt: new Date(current.at).toISOString(),
    modalities: PROCESS_SEARCH_MODALITIES.map((modality) => withAvailability(modality, current)),
  };
}

/** A modalidade com a disponibilidade de agora (validação do pedido). */
export async function modalityWithAvailability(id: string): Promise<Modality | null> {
  const modality = modalityById(id);
  if (!modality) return null;
  return withAvailability(modality, await snapshot());
}

