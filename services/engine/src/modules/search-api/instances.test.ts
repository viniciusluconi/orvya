/**
 * Consultas públicas de 2º grau e de turma recursal (17/10/2026): roteamento do número ("0000" e o
 * recurso em andamento), perfis por instância, chaves dos andamentos com o grau, sinal de recurso,
 * junção ao 1º grau, e-SAJ do 2º grau (`cposg`), PJe-JT com `X-Grau-Instancia: 2` e a coleta
 * completa com o registro de cada instância. Portais simulados no próprio processo (páginas
 * sintéticas no formato observado); nenhum pedido sai da máquina.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";
import { formatCnjNumber, isValidCnjNumber } from "./engine/lib/cnj";
import { syntheticTestNumber } from "./engine/server/publicCourts/admin";
import { appealFromMovements, mergeAppeal } from "./engine/server/publicCourts/appeal";
import { readPublicCourtConfig } from "./engine/server/publicCourts/config";
import { connectorFor, type ConnectorDeps } from "./engine/server/publicCourts/connectors";
import { accountKeyFor } from "./engine/server/publicCourts/courtAccount";
import {
  appealCourtOf, courtHasGrade, gradeMovementKey, gradeProfiles, PUBLIC_COURT_DEFS, PUBLIC_COURTS, publicCourtFromCnj,
  publicRouteFromCnj, stripGradeMovementKey,
} from "./engine/server/publicCourts/courts";
import { readPublicProcess } from "./engine/server/publicCourts/payload";
import type { PublicProcess } from "./engine/server/publicCourts/types";

/** Número válido com sequência, ano, `J.TR` e origem dados. */
function cnj(sequence: string, year: string, jtr: string, origin: string): string {
  let remainder = 0;
  for (const digit of `${sequence}${year}${jtr}${origin}00`) remainder = (remainder * 10 + Number(digit)) % 97;
  const digits = `${sequence}${String(98 - remainder).padStart(2, "0")}${year}${jtr}${origin}`;
  assert.ok(isValidCnjNumber(digits));
  return digits;
}

const TJSP = "10001230620228260100"; // número das fixtures do e-SAJ do 1º grau
const page = (name: string) => readFileSync(join(process.cwd(), "tests/fixtures/public-courts", name), "utf8");
const html = (body: string) => new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });


test("roteamento: origem 0000 vai ao 2º grau do conector do J.TR; o 1º grau não muda", () => {
  assert.deepEqual(publicRouteFromCnj(cnj("2043989", "2025", "826", "0000")), { court: "TJSP", grade: "G2" });
  assert.deepEqual(publicRouteFromCnj(TJSP), { court: "TJSP", grade: "G1" });
  // TJPR: o primeiro dígito separa o eproc (6) e o Projudi também no 2º grau.
  assert.deepEqual(publicRouteFromCnj(cnj("6000001", "2025", "816", "0000")), { court: "TJPR", grade: "G2" });
  assert.deepEqual(publicRouteFromCnj(cnj("0007049", "2023", "816", "0000")), { court: "TJPR_PROJUDI", grade: "G2" });
  // Regiões federais com seções: o próprio TRF.
  assert.deepEqual(publicRouteFromCnj(cnj("5005617", "2023", "404", "0000")), { court: "TRF4", grade: "G2" });
  assert.deepEqual(publicRouteFromCnj(cnj("5000001", "2025", "402", "0000")), { court: "TRF2", grade: "G2" });
  assert.deepEqual(publicRouteFromCnj(cnj("6000001", "2025", "406", "0000")), { court: "TRF6", grade: "G2" });
  assert.deepEqual(publicRouteFromCnj(cnj("0001634", "2026", "509", "0000")), { court: "TRT9", grade: "G2" });
  // Sem consulta pública do 2º grau (TJES manda ao PDPJ, TJTO pede gov.br): o JUS.BR atende.
  assert.equal(publicRouteFromCnj(cnj("0000001", "2025", "808", "0000")), null);
  assert.equal(publicRouteFromCnj(cnj("0000001", "2025", "827", "0000")), null);
  assert.equal(publicCourtFromCnj(cnj("2043989", "2025", "826", "0000")), null);
  // O recurso das seções vai ao TRF delas.
  assert.equal(appealCourtOf("JFPR"), "TRF4");
  assert.equal(appealCourtOf("JFES"), "TRF2");
  assert.equal(appealCourtOf("JFMG"), "TRF6");
  assert.equal(appealCourtOf("TJSP"), "TJSP");
  for (const court of ["TRF2", "TRF4", "TRF6"] as const) {
    const number = syntheticTestNumber(court);
    assert.equal(number.slice(16), "0000");
    assert.equal(publicRouteFromCnj(number)?.court, court);
  }
});

test("perfis por instância: 2º grau, turma recursal própria e a do 2º grau quando não há", () => {
  const tjsp = gradeProfiles("TJSP", "G2");
  assert.deepEqual(tjsp.map((profile) => [profile.baseUrl, profile.service, profile.grade]), [["https://esaj.tjsp.jus.br/cposg", "PUBLIC_TJSP_G2", "G2"]]);
  assert.deepEqual(gradeProfiles("TJSP", "TR").map((profile) => profile.baseUrl), ["https://esaj.tjsp.jus.br/cposgcr"]);
  // TJAL: as turmas recursais estão no próprio `cposg5`.
  assert.deepEqual(gradeProfiles("TJAL", "TR").map((profile) => profile.baseUrl), ["https://www2.tjal.jus.br/cposg5"]);
  // TJRJ: os números 08/09 vão primeiro ao PJe do 2º grau.
  assert.deepEqual(gradeProfiles("TJRJ", "G2", cnj("0800001", "2025", "819", "0000")).map((profile) => profile.system), ["PJE", "EPROC"]);
  assert.deepEqual(gradeProfiles("TJRJ", "G2", cnj("3000001", "2025", "819", "0000")).map((profile) => profile.system), ["EPROC", "PJE"]);
  // PJe-JT: a mesma API e o mesmo serviço do regional (uma consulta por vez).
  assert.deepEqual(gradeProfiles("TRT9", "G2").map((profile) => [profile.adapter, profile.service]), [["PJE_JT", "PUBLIC_TRT9"]]);
  assert.equal(courtHasGrade("TJES", "G2"), false);
  assert.equal(courtHasGrade("TRF4", "G1"), false);
  // TRF5: o PJe 1.x só para a seção do número.
  assert.deepEqual(gradeProfiles("TRF5", "G1", cnj("0800001", "2019", "405", "8100")).map((profile) => profile.adapter ?? profile.system), ["PJE", "PJE_SEAM"]);
  assert.equal(gradeProfiles("TRF5", "G1", cnj("0800001", "2019", "405", "8100"))[1].baseUrl, "https://pje.jfce.jus.br/pjeconsulta");
  // Conta do 2º grau: o perfil próprio no eproc, o do conector no Projudi e no TRF4.
  assert.equal(accountKeyFor("TJPR", "G2"), "TJPR_G2");
  assert.equal(accountKeyFor("TJPR", "G1"), "TJPR");
  assert.equal(accountKeyFor("TJPR_PROJUDI", "G2"), "TJPR_PROJUDI");
  assert.equal(accountKeyFor("TRF4", "G2"), "TRF4");
});

test("chaves do recurso trazem o grau e voltam ao formato do leitor", () => {
  assert.equal(gradeMovementKey("TJSP:ESAJ:2022-08-31:abc:1", "G2"), "TJSP:ESAJ:G2:2022-08-31:abc:1");
  assert.equal(gradeMovementKey("TJSP:ESAJ:2022-08-31:abc:1", "G1"), "TJSP:ESAJ:2022-08-31:abc:1");
  assert.equal(stripGradeMovementKey("TJSP:ESAJ:G2:2022-08-31:abc:1", "G2"), "TJSP:ESAJ:2022-08-31:abc:1");
  assert.equal(stripGradeMovementKey("TJSP:ESAJ:2022-08-31:abc:1", "G2"), "TJSP:ESAJ:2022-08-31:abc:1");
});

const movement = (description: string, at = "2026-01-01T10:00", detail: string | null = null) => ({ key: `X:${description}`, at, description, detail, sequence: null });

test("sinal de recurso pelos andamentos do 1º grau", () => {
  assert.equal(appealFromMovements([movement("Remetidos os Autos (em grau de recurso) para TRF4")]), "G2");
  assert.equal(appealFromMovements([movement("Remetidos os Autos para o Tribunal de Justiça/Colégio Recursal - Processamento de Grupos e Câmaras")]), "G2");
  assert.equal(appealFromMovements([movement("Remetidos os autos para a Turma Recursal")]), "TR");
  assert.equal(appealFromMovements([movement("Remetidos os autos para Órgão jurisdicional competente para processar recurso")]), "G2");
  // A volta mais recente encerra o recurso.
  assert.equal(appealFromMovements([movement("Recebidos os autos do Tribunal de Justiça"), movement("Remetidos os Autos para o Tribunal de Justiça")]), null);
  assert.equal(appealFromMovements([movement("Juntada de Petição"), movement("Remetidos os Autos para o Tribunal de Justiça")]), "G2");
  // Remessas internas não são recurso.
  assert.equal(appealFromMovements([movement("Remetidos os Autos para o Contador")]), null);
  assert.equal(appealFromMovements([movement("Conclusos para despacho")]), null);
});

const firstProcess: PublicProcess = {
  court: "TJSP", system: "ESAJ", number: formatCnjNumber(TJSP), digits: TJSP, filedAt: "2022-08-31T10:00", status: "Em grau de recurso",
  division: "1ª Vara Cível", judge: null, classe: "Procedimento Comum Cível", subjects: [], parties: [], claimAmount: null,
  movements: [movement("Remetidos os Autos para o Tribunal de Justiça", "2026-02-01T10:00")], movementsComplete: true,
};

test("junção: capa do 1º grau, resumo do recurso e andamentos das duas instâncias com o conector de cada uma", () => {
  const appeal: PublicProcess = { ...firstProcess, grade: "G2", division: "5ª Câmara de Direito Privado", judge: "Relatora Sintética", classe: "Apelação Cível",
    movements: [{ ...movement("Conclusos ao Relator", "2026-03-01T10:00"), key: "TJSP:ESAJ:G2:x", grade: "G2" }] };
  const merged = mergeAppeal(firstProcess, appeal);
  assert.equal(merged.division, "1ª Vara Cível");
  assert.deepEqual(merged.appellate, { grade: "G2", system: "ESAJ", division: "5ª Câmara de Direito Privado", judge: "Relatora Sintética", classe: "Apelação Cível", status: "Em grau de recurso", filedAt: "2022-08-31T10:00" });
  assert.deepEqual(merged.movements.map((item) => item.grade ?? "G1"), ["G2", "G1"]);
  // O cache aceita os campos novos e as coletas antigas (sem eles).
  assert.ok(readPublicProcess(merged));
  assert.ok(readPublicProcess(firstProcess));
});

/** Página do 2º grau do e-SAJ (`cposg`) no formato observado em 17/10/2026, com dados sintéticos. */
function cposgDetail(digits: string): string {
  return `<html><body>
    <span id="numeroProcesso">${formatCnjNumber(digits)}</span>
    <div id="classeProcesso">Apelação Cível</div><div id="assuntoProcesso">Indenização por Dano Moral</div>
    <div id="secaoProcesso">Direito Privado 2</div><div id="orgaoJulgadorProcesso">5ª Câmara de Direito Privado</div>
    <div id="relatorProcesso">RELATORA SINTÉTICA</div><div id="situacaoProcesso">Em andamento</div>
    <a href="show.do?processo.codigo=PRINCIPAL0001">Processo principal</a>
    <div id="containerMovimentacoesAjax"></div>
    <script>var cdProcessoMovimentacoes = 'RI0SINTETICO1';</script>
  </body></html>`;
}

const cposgMovements = `<table><tbody id="tabelaMovimentacoesAjax">
  <tr class="fundoClaro movimentacaoProcesso"><td class="dataMovimentacaoProcesso"> 24/05/2026 </td><td></td>
    <td class="descricaoMovimentacaoProcesso"> Conclusos ao Relator <br/> <span style="font-style: italic;">Relatora Sintética</span></td></tr>
  <tr class="fundoEscuro movimentacaoProcesso"><td class="dataMovimentacaoProcesso"> 20/05/2026 </td><td></td>
    <td class="descricaoMovimentacaoProcesso"> Distribuído por Sorteio <br/> </td></tr>
</tbody></table>`;

function esajDeps(court: "TJSP", requests: string[]): ConnectorDeps {
  const config = readPublicCourtConfig(court, { kind: "PUBLIC_TJSP", exists: true, enabled: true, config: {}, secrets: {},
    updatedAt: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null });
  const fetch = (async (input: URL) => {
    requests.push(`${input.pathname}${input.search}`);
    if (input.pathname === "/cposg/search.do") return html(cposgDetail(input.searchParams.getAll("dePesquisaNuUnificado")[0].replace(/\D/g, "")));
    if (input.pathname === "/cposg/carregarMovimentacoesAjax.do") return html(cposgMovements);
    return new Response("", { status: 404 });
  }) as ConnectorDeps["fetch"];
  return { court, config, solver: null, fetch, trace: { captcha: "NONE" } } as ConnectorDeps;
}

test("e-SAJ do 2º grau: busca por dePesquisaNuUnificado, relator e órgão julgador, andamentos pelo cdProcesso", async () => {
  const digits = cnj("2043989", "2025", "826", "0000");
  const requests: string[] = [];
  const definition = gradeProfiles("TJSP", "G2")[0];
  const process = await connectorFor("TJSP")(digits, { ...esajDeps("TJSP", requests), definition });
  assert.equal(process.division, "Direito Privado 2 - 5ª Câmara de Direito Privado");
  assert.equal(process.judge, "RELATORA SINTÉTICA");
  assert.equal(process.status, "Em andamento");
  assert.deepEqual(process.movements.map((item) => item.description), ["Conclusos ao Relator", "Distribuído por Sorteio"]);
  assert.equal(process.movementsComplete, true);
  assert.match(requests[0], /dePesquisaNuUnificado=/);
  // O código do próprio processo, não o do processo principal linkado na página.
  assert.match(requests[1], /cdProcesso=RI0SINTETICO1/);
});

test("PJe-JT do 2º grau: cabeçalho X-Grau-Instancia 2 e Referer da instância", async () => {
  const digits = cnj("0001634", "2026", "509", "0000");
  const seen: Record<string, string>[] = [];
  const config = readPublicCourtConfig("TRT9", { kind: "PUBLIC_TRT9", exists: true, enabled: true, config: {}, secrets: {},
    updatedAt: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null });
  const fetch = (async (_input: URL, init: RequestInit) => {
    seen.push(init.headers as Record<string, string>);
    return new Response(null, { status: 204 });
  }) as ConnectorDeps["fetch"];
  await assert.rejects(connectorFor("TRT9")(digits, { court: "TRT9", config, solver: null, fetch, trace: { captcha: "NONE" }, definition: gradeProfiles("TRT9", "G2")[0] }),
    (error: Error & { code?: string }) => error.code === "NOT_FOUND");
  assert.equal(seen[0]["X-Grau-Instancia"], "2");
  assert.match(seen[0].Referer, /\/detalhe-processo\/[\d.-]+\/2$/);
});

