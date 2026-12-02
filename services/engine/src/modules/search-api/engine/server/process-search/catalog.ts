import { createHash } from "node:crypto";
import type { PublicCourt } from "@prisma/client";
import { STF_CLASSES } from "../../lib/jusbr";
import type {
  CnjAccept,
  ModalityDefinition,
  ModalityField,
  ModalityGrade,
  ModalityNotice,
  ModalitySegment,
} from "../../lib/process-search/catalog";
import { BRAZIL_STATES } from "../../lib/states";
import { SYSTEM_CAPABILITIES } from "../publicCourts/capabilities";
import {
  courtHasGrade,
  courtSegment,
  GRADE_LABELS,
  gradeProfiles,
  PUBLIC_COURT_DEFS,
  PUBLIC_COURTS,
  type PublicCourtDef,
} from "../publicCourts/courts";

/**
 * Modalidades da Consulta processual montadas dos conectores próprios (`courts.ts`): uma por
 * conector e instância que ele lê (perfil principal, `alternatives` e `appellate`; turma recursal só
 * com perfil próprio), mais as nacionais: o JUS.BR pelo número, o STF por classe e número e o lote
 * por OAB pelo JUS.BR e pelo Comunica/DJEN. Só número CNJ nos tribunais (os conectores consultam pelo número),
 * nenhum campo de credencial. A disponibilidade de cada uma é calculada à parte
 * (`availability.ts`). Alcançado pelo worker: só imports relativos.
 */

const NATIONAL = { group: "NACIONAL", groupLabel: "Todos os tribunais", segment: "NATIONAL" as const };

const GRADE_ORDER: ModalityGrade[] = ["G1", "G2", "TR", "SUP"];

const NUMBER_FIELD = { name: "numero", label: "Número do processo", type: "cnj", required: true } as const;

const unique = <T>(items: T[]) => [...new Set(items)];

const versionOf = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/** Números do 1º grau do conector: `J.TR` (e os `alsoJtr`), origens e primeiro dígito; nunca "0000". */
function firstGradeAccepts(def: PublicCourtDef): CnjAccept {
  return {
    jtr: [def.jtr, ...(def.alsoJtr ?? [])],
    ...(def.origins && !def.origins.includes("0000") ? { origins: def.origins } : {}),
    excludeOrigins: ["0000"],
    ...(def.firstDigit ? { firstDigit: def.firstDigit } : {}),
  };
}

/**
 * Números lidos no 2º grau ou na turma recursal: as ações do tribunal (origem "0000") e os recursos
 * do 1º grau com o mesmo número, inclusive os das seções que recorrem a este conector (JFPR, JFSC e
 * JFRS ao TRF4; JFRJ e JFES ao TRF2; JFMG ao TRF6).
 */
function appellateAccepts(court: PublicCourt): CnjAccept[] {
  const def = PUBLIC_COURT_DEFS[court];
  const own: CnjAccept = {
    jtr: [def.jtr, ...(def.alsoJtr ?? [])],
    ...(def.firstDigit ? { firstDigit: def.firstDigit } : {}),
  };
  const sections = PUBLIC_COURTS.filter(
    (child) => child !== court && PUBLIC_COURT_DEFS[child].appealCourt === court,
  ).map((child) => {
    const rule = firstGradeAccepts(PUBLIC_COURT_DEFS[child]);
    return { ...rule, excludeOrigins: undefined };
  });
  return [own, ...sections];
}

function gradeSystems(court: PublicCourt, grade: ModalityGrade): string[] {
  return unique(gradeProfiles(court, grade).map((profile) => profile.systemLabel));
}

function listText(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`;
}

function courtNotices(court: PublicCourt, grade: ModalityGrade, systems: string[]): ModalityNotice[] {
  const def = PUBLIC_COURT_DEFS[court];
  const profiles = gradeProfiles(court, grade);
  const notices: ModalityNotice[] = [
    {
      code: "NO_FALLBACK",
      tone: "info",
      text: `Consulta só no ${def.acronym} (${listText(systems)}). Se o tribunal não responder, a consulta para e você escolhe o próximo passo, como consultar pelo JUS.BR.`,
    },
  ];
  if (grade === "SUP")
    notices.push({
      code: "APPEAL_NUMBER",
      tone: "info",
      text: court === "CNJ"
        ? "Informe o número do procedimento no CNJ. A consulta automática pelo número também traz os números 2.00 ao CNJ."
        : `Informe o número único do processo: o recurso ao ${def.acronym} mantém o número do processo na origem. Na consulta automática pelo número, só as ações originárias (J.TR ${def.jtr[0]}.${def.jtr.slice(1)}) vêm ao ${def.acronym}; os recursos seguem pelo JUS.BR.`,
    });
  else if (grade !== "G1")
    notices.push({
      code: "APPEAL_NUMBER",
      tone: "info",
      text: "Informe o número do recurso no tribunal ou o número do processo no 1º grau: o recurso costuma manter o mesmo número.",
    });
  if (court === "TST")
    notices.push({
      code: "PJE_ONLY",
      tone: "warning",
      text: "Só os processos já no PJe do TST: os do sistema anterior (e-SIJ) aparecem como não encontrados.",
    });
  if (profiles.some((profile) => profile.browser))
    notices.push({
      code: "SLOW",
      tone: "info",
      text: "O portal do tribunal exige um navegador: a consulta pode levar até 1 minuto.",
    });
  if (profiles.some((profile) => profile.adapter === "TJPA_UNIFICADA"))
    notices.push({
      code: "LEGACY_ONLY",
      tone: "warning",
      text: "Só os processos do sistema legado (SAP): os do PJe aparecem como não encontrados.",
    });
  const capability = SYSTEM_CAPABILITIES[profiles[0]?.system ?? def.system];
  notices.push({
    code: "CAPABILITIES",
    tone: "info",
    text: `Traz as partes (${capability.parties}), os advogados (${capability.lawyers}) e os andamentos (${capability.movements}).`,
  });
  notices.push({
    code: "SEALED_EXCLUDED",
    tone: "info",
    text: "Processos em segredo de justiça ficam de fora da consulta.",
  });
  return notices;
}

function segmentOf(court: PublicCourt): ModalitySegment {
  return courtSegment(court);
}

function courtModalities(): ModalityDefinition[] {
  const items: ModalityDefinition[] = [];
  for (const court of PUBLIC_COURTS) {
    const def = PUBLIC_COURT_DEFS[court];
    if (def.noReader) continue;
    for (const grade of GRADE_ORDER) {
      if (!courtHasGrade(court, grade)) continue;
      // Turma recursal sem perfil próprio usa os do 2º grau: a modalidade "2º grau" já a cobre.
      if (grade === "TR" && !def.appellate?.some((profile) => profile.grade === "TR")) continue;
      const systems = gradeSystems(court, grade);
      if (!systems.length) continue;
      // Tribunal superior e conselho: os números dos processos que ele julga (`national`).
      const accepts = def.national ? [{ segments: def.national.segments }] : grade === "G1" ? [firstGradeAccepts(def)] : appellateAccepts(court);
      const field: ModalityField = {
        ...NUMBER_FIELD,
        accepts,
        acceptsMessage:
          def.national
            ? `Este número não é de um processo que o ${def.acronym} julga.`
            : grade === "G1"
              ? `Este número não é do 1º grau do ${def.acronym}${systems.length === 1 ? ` (${systems[0]})` : ""}.`
              : `Este número não é do ${def.acronym}.`,
        hint: def.national
          ? court === "CNJ"
            ? "Número do procedimento no CNJ (J.TR 2.00)."
            : `Ação originária (J.TR ${def.jtr[0]}.${def.jtr.slice(1)}) ou o número do processo na origem.`
          : def.firstDigit?.equals
            ? `Números iniciados por ${def.firstDigit.equals}.`
            : def.firstDigit?.not
              ? `Números que não começam com ${def.firstDigit.not}.`
              : undefined,
      };
      const base = {
        id: `${def.slug}.${grade.toLowerCase()}`,
        group: def.acronym,
        groupLabel: `${def.acronym} — ${def.name}`,
        segment: segmentOf(court),
        label: `${(grade === (def.grade ?? "G1") && def.gradeLabel) || GRADE_LABELS[grade]} — ${listText(systems)}`,
        source: "COURT" as const,
        court,
        grade,
        systems,
        fields: [field],
        // A consulta automática pelo número só traz ao superior os números do `J.TR` dele (`publicRouteFromCnj`).
        ...(def.national ? { routes: [{ jtr: [def.jtr] }] } : {}),
        notices: courtNotices(court, grade, systems),
      };
      items.push({ ...base, version: versionOf([base.id, base.source, base.court, base.grade, base.fields]) });
    }
  }
  return items;
}

function nationalModalities(): ModalityDefinition[] {
  const quota: ModalityNotice = {
    code: "JUSBR_QUOTA",
    tone: "info",
    text: "Conta na cota diária de consultas do escritório ao JUS.BR.",
  };
  const sealed: ModalityNotice = {
    code: "SEALED_EXCLUDED",
    tone: "info",
    text: "Processos em segredo de justiça ficam de fora da consulta.",
  };
  const items: Omit<ModalityDefinition, "version">[] = [
    {
      id: "djen.oab",
      ...NATIONAL,
      label: "Pela OAB",
      source: "OAB",
      court: null,
      grade: null,
      systems: ["JUS.BR", "Comunica (DJEN)"],
      fields: [
        {
          name: "numero",
          label: "Número da OAB",
          type: "text",
          required: true,
          pattern: "^\\d{1,8}[A-Z]?$",
          patternMessage: "Informe o número da OAB (ex.: 94049 ou 94049A).",
          maxLength: 9,
          inputMode: "text",
          placeholder: "94049",
          uppercase: true,
        },
        {
          name: "uf",
          label: "UF",
          type: "select",
          required: true,
          options: BRAZIL_STATES.map((state) => ({ value: state.uf, label: `${state.uf} — ${state.name}` })),
        },
      ],
      notices: [
        {
          code: "OAB_DJEN",
          tone: "info",
          text: "Procura os processos dessa OAB no JUS.BR e nas publicações do Diário de Justiça Eletrônico Nacional ao mesmo tempo; os primeiros aparecem em segundos. As partes que faltarem são completadas pelo JUS.BR, pelo DJEN e pelo tribunal. Processos sem andamento nem publicação há mais de dois anos aparecem marcados e ficam fora da importação automática.",
        },
        sealed,
      ],
    },
    {
      id: "jusbr.numero",
      ...NATIONAL,
      label: "JUS.BR pelo número CNJ",
      source: "JUSBR",
      court: null,
      grade: null,
      systems: ["JUS.BR (PDPJ)"],
      fields: [
        { ...NUMBER_FIELD },
        {
          name: "grau",
          label: "Instância",
          type: "select",
          required: false,
          default: "AUTO",
          options: [
            { value: "AUTO", label: "Automática (o andamento principal)" },
            { value: "G1", label: "1º grau" },
            { value: "G2", label: "2º grau" },
          ],
        },
      ],
      notices: [
        {
          code: "NO_FALLBACK",
          tone: "info",
          text: "Consulta só no JUS.BR, sem passar pelo tribunal.",
        },
        {
          code: "JUSBR_MOVEMENTS",
          tone: "info",
          text: "Traz a capa e as partes com os advogados; os andamentos chegam depois do cadastro, pelo enriquecimento ou pelo monitoramento.",
        },
        quota,
        sealed,
      ],
    },
    {
      id: "stf.classe-numero",
      ...NATIONAL,
      label: "Processo originário no STF",
      source: "STF",
      court: null,
      grade: null,
      systems: ["JUS.BR (PDPJ)"],
      fields: [
        {
          name: "classe",
          label: "Classe",
          type: "select",
          required: true,
          options: STF_CLASSES.map((value) => ({ value, label: value })),
        },
        {
          name: "numero",
          label: "Número no STF",
          type: "text",
          required: true,
          pattern: "^\\d{1,10}$",
          patternMessage: "Informe o número do processo no STF (só dígitos).",
          maxLength: 10,
          inputMode: "numeric",
          placeholder: "1234",
        },
      ],
      notices: [quota, sealed],
    },
  ];
  return items.map((item) => ({ ...item, version: versionOf([item.id, item.source, item.fields]) }));
}

/** Catálogo estático (sem a disponibilidade): nacionais primeiro, depois os tribunais. */
export const PROCESS_SEARCH_MODALITIES: readonly ModalityDefinition[] = [
  ...nationalModalities(),
  ...courtModalities(),
];

const BY_ID = new Map(PROCESS_SEARCH_MODALITIES.map((modality) => [modality.id, modality]));

/** Versão do catálogo: muda quando alguma modalidade entra, sai ou muda de campos. */
export const CATALOG_VERSION = versionOf(PROCESS_SEARCH_MODALITIES.map((modality) => [modality.id, modality.version]));

export function modalityById(id: string): ModalityDefinition | null {
  return BY_ID.get(id) ?? null;
}
