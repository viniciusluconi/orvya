import assert from "node:assert/strict";
import { test } from "vitest";
import { MODALITY_ID_PATTERN, validateModalityParameters, type ModalityDefinition } from "./engine/lib/process-search/catalog";
import { CATALOG_VERSION, modalityById, PROCESS_SEARCH_MODALITIES } from "./engine/server/process-search/catalog";
import { courtHasGrade, gradeProfiles, PUBLIC_COURT_DEFS, PUBLIC_COURTS } from "./engine/server/publicCourts/courts";

/** Número CNJ válido (dígito verificador pelo módulo 97) a partir das partes. */
function cnj(sequence: string, year: string, segment: string, court: string, origin: string): string {
  const base = `${sequence}${year}${segment}${court}${origin}`;
  const check = String(98n - (BigInt(`${base}00`) % 97n)).padStart(2, "0");
  return `${sequence}${check}${year}${segment}${court}${origin}`;
}

const modality = (id: string): ModalityDefinition => {
  const found = modalityById(id);
  assert.ok(found, `modalidade ${id}`);
  return found;
};

test("catálogo: ids estáveis e únicos, uma modalidade por conector e instância, nacionais primeiro", () => {
  const ids = PROCESS_SEARCH_MODALITIES.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, MODALITY_ID_PATTERN);
  assert.deepEqual(ids.slice(0, 3), ["djen.oab", "jusbr.numero", "stf.classe-numero"]);
  for (const court of PUBLIC_COURTS) {
    const def = PUBLIC_COURT_DEFS[court];
    for (const grade of ["G1", "G2", "TR"] as const) {
      const ownTr = grade !== "TR" || Boolean(def.appellate?.some((profile) => profile.grade === "TR"));
      const expected = !def.noReader && courtHasGrade(court, grade) && ownTr && gradeProfiles(court, grade).length > 0;
      assert.equal(Boolean(modalityById(`${def.slug}.${grade.toLowerCase()}`)), expected, `${court} ${grade}`);
    }
  }
  assert.match(CATALOG_VERSION, /^[0-9a-f]{16}$/);
  for (const item of PROCESS_SEARCH_MODALITIES) assert.match(item.version, /^[0-9a-f]{16}$/);
});

test("catálogo: nenhum campo de credencial e avisos em todas as modalidades", () => {
  const forbidden = /login|senha|password|chave|token|seed|certificad|cpf|totp/i;
  for (const item of PROCESS_SEARCH_MODALITIES) {
    for (const field of item.fields) {
      assert.doesNotMatch(field.name, forbidden, `${item.id}.${field.name}`);
      assert.doesNotMatch(field.label, forbidden, `${item.id}.${field.label}`);
    }
    assert.ok(item.notices.length > 0, item.id);
    if (item.source === "COURT") assert.ok(item.notices.some((notice) => notice.code === "NO_FALLBACK"), item.id);
  }
});

test("catálogo: validação pelo schema da modalidade (número, instância, sistema e opções)", () => {
  const eproc = cnj("6000963", "2026", "8", "16", "0021");
  const projudi = cnj("0035226", "2025", "8", "16", "0021");
  const original = cnj("0001234", "2026", "8", "16", "0000");
  // TJPR: o eproc só aceita números iniciados por 6; o Projudi, os demais.
  assert.deepEqual(validateModalityParameters(modality("tjpr.g1"), { numero: eproc }), { ok: true, values: { numero: eproc } });
  const wrongSystem = validateModalityParameters(modality("tjpr.g1"), { numero: projudi });
  assert.equal(wrongSystem.ok, false);
  assert.equal(validateModalityParameters(modality("tjpr-projudi.g1"), { numero: projudi }).ok, true);
  // Origem "0000" é do tribunal: não serve ao 1º grau, serve ao 2º.
  assert.equal(validateModalityParameters(modality("tjpr.g1"), { numero: cnj("6001234", "2026", "8", "16", "0000") }).ok, false);
  assert.equal(validateModalityParameters(modality("tjpr-projudi.g2"), { numero: original }).ok, true);
  // O TRF4 lê o recurso das seções (JFPR, origem 70xx) e as ações originárias (0000).
  assert.equal(validateModalityParameters(modality("trf4.g2"), { numero: cnj("5001234", "2026", "4", "04", "7000") }).ok, true);
  assert.equal(validateModalityParameters(modality("trf4.g2"), { numero: cnj("5001234", "2026", "4", "04", "0000") }).ok, true);
  assert.equal(validateModalityParameters(modality("trf4.g2"), { numero: eproc }).ok, false);
  // Dígito verificador, campo desconhecido e obrigatório.
  const invalid = validateModalityParameters(modality("tjsp.g1"), { numero: "1234567-00.2026.8.26.0100" });
  assert.equal(invalid.ok, false);
  const extra = validateModalityParameters(modality("tjsp.g1"), { numero: cnj("1234567", "2026", "8", "26", "0100"), senha: "x" });
  assert.ok(!extra.ok && "senha" in extra.fields);
  assert.equal(validateModalityParameters(modality("tjsp.g1"), {}).ok, false);
  // OAB: número com a letra do suplementar em maiúsculas e a UF da lista.
  assert.deepEqual(validateModalityParameters(modality("djen.oab"), { numero: " 94.049a ", uf: "PR" }), {
    ok: true,
    values: { numero: "94049A", uf: "PR" },
  });
  assert.equal(validateModalityParameters(modality("djen.oab"), { numero: "94049", uf: "XX" }).ok, false);
  // STF: classe da lista e número só com dígitos; JUS.BR com o grau padrão.
  assert.equal(validateModalityParameters(modality("stf.classe-numero"), { classe: "ADI", numero: "1234" }).ok, true);
  assert.equal(validateModalityParameters(modality("stf.classe-numero"), { classe: "ADI", numero: "12a" }).ok, false);
  assert.deepEqual(validateModalityParameters(modality("jusbr.numero"), { numero: projudi }), {
    ok: true,
    values: { numero: projudi, grau: "AUTO" },
  });
});


