import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseEprocDetail,
  parseEsajDetail,
  parseProjudiDetail,
  parseCaptcha,
  classifyEsajResult,
  fullPartyDocument,
} from './engine/server/publicCourts/parsers';
import { publicProcessSchema } from './engine/server/publicCourts/payload';
import { maskDocument, scrubDocuments } from './engine/server/admin/credentials';
import { parseSearchPage } from './engine/server/jusbr/client';
import { allowedHost, parseDailyListLine } from './engine/server/cnj/dailyList';
import { publicCollectionKey } from './engine/server/publicCourts/shared';
const fixture = (name: string) =>
  readFileSync(join(__dirname, '../../../test/fixtures/search-api', name), 'utf8');
describe('parsers judiciais adaptados do repositório original', () => {
  it('lê capa, partes e andamentos do eproc sem inventar dados', () => {
    const p = parseEprocDetail(fixture('eproc-detail.html'), 'TJPR', '60012342020268160021');
    expect(p.digits).toBe('60012342020268160021');
    expect(p.parties.length).toBeGreaterThan(0);
    expect(p.movements.length).toBeGreaterThan(0);
    expect(p.movementsComplete).toBe(true);
  });
  it('lê os eventos do eproc pela conta, numerados com &nbsp sem ponto e vírgula', () => {
    // Formato da sessão autenticada do TJPR (01/11/2026): `<span>22&nbsp</span>` e `id="trEvento…"`.
    const html = fixture('eproc-detail.html')
      .replace('<tr class="infraTrClara"><td>2</td>', '<tr id="trEvento2" class="infraTrClara"><td ><span style="display:flex;">2&nbsp</span></td>')
      .replace('<tr class="infraTrEscura"><td>1</td>', '<tr id="trEvento1" class="infraTrEscura"><td ><span style="display:flex;">1&nbsp</span></td>');
    const p = parseEprocDetail(html, 'TJPR', '60012342020268160021');
    expect(p.movements.map((m) => m.sequence)).toEqual([2, 1]);
    // Linhas de evento que o leitor não entende falham, em vez de virar histórico vazio e completo.
    expect(() =>
      parseEprocDetail(html.replace(/>(\d)&nbsp</g, '>Ev.$1<'), 'TJPR', '60012342020268160021'),
    ).toThrow(/formato da tabela de eventos/);
  });
  it('lê resultados do e-SAJ e reconhece ausência de processo', () => {
    const p = parseEsajDetail(fixture('esaj-detail.html'), '10001230620228260100');
    expect(p.parties.length).toBeGreaterThan(0);
    expect(p.classe).toBeTruthy();
    expect(classifyEsajResult(fixture('esaj-not-found.html')).kind).toBe('NOT_FOUND');
  });
  it('preserva sequência, segundos e autoria dos atos do Projudi', () => {
    const p = parseProjudiDetail(fixture('projudi-detail-sintetico.html'), '00350000620258160021');
    expect(p.movements.length).toBeGreaterThan(0);
    expect(p.movements.some((m) => m.sequence !== null)).toBe(true);
    expect(p.movements.some((m) => m.movedBy)).toBe(true);
  });
  it('aceita o CNPJ alfanumérico das partes, inteiro ou mascarado', () => {
    // Exemplo da Receita Federal (IN RFB 2.229/2024).
    expect(fullPartyDocument('12.ABC.345/01DE-35')).toBe('12ABC34501DE35');
    expect(fullPartyDocument('12.ABC.345/01DE-35 - Pessoa Jurídica')).toBe('12ABC34501DE35');
    expect(fullPartyDocument('12.ABC.345/01DE-36')).toBeNull();
    expect(fullPartyDocument('11.222.333/0001-81')).toBe('11222333000181');
    expect(fullPartyDocument('123.456.789-09')).toBe('12345678909');
    const html = fixture('eproc-detail.html').replace('(12.3**************)', '(12.A**************)');
    const p = parseEprocDetail(html, 'TJPR', '60012342020268160021');
    expect(p.parties[0]).toMatchObject({ name: 'COMERCIAL EXEMPLO LTDA', kind: 'COMPANY', documentPrefix: '12A' });
    const party = { ...p.parties[0], document: '12ABC34501DE35' };
    expect(publicProcessSchema.shape.parties.parse([party])[0].document).toBe('12ABC34501DE35');
    expect(maskDocument('12ABC34501DE35')).toBe('12.•••.•••/••••-35');
    expect(scrubDocuments('Usuário 12.ABC.345/01DE-35 recusado')).toBe('Usuário 12.•••.•••/••••-35 recusado');
  });
  it('identifica Turnstile e recusa dados sigilosos no JUS.BR', () => {
    expect(parseCaptcha(fixture('eproc-form-turnstile.html'))?.kind).toBe('TURNSTILE');
    expect(
      parseSearchPage(
        { content: [{ numeroProcesso: '10001230620228260100', nivelSigilo: 1, tramitacoes: [] }] },
        { publicOnly: true },
      ).rows,
    ).toHaveLength(0);
  });
  it('valida a allowlist do arquivo diário', () => {
    expect(allowedHost(new URL('https://evil.example/file'), [])).toBe(false);
    expect(allowedHost(new URL('http://cnj.jus.br/file'), [])).toBe(false);
    expect(allowedHost(new URL('https://cnj-public.s3-sa-east-1.amazonaws.com/file'), [])).toBe(true);
    expect(allowedHost(new URL('https://user:pass@cnj.jus.br/file'), [])).toBe(false);
  });
  it('reconhece apenas linhas válidas e mantém a identidade da coleta estável', () => {
    expect(parseDailyListLine('[')).toBeNull();
    expect(parseDailyListLine('{broken}')).toBeNull();
    expect(
      parseDailyListLine(
        JSON.stringify({ numeroProcesso: '1000123-06.2022.8.26.0100', operacao: 'ALTERACAO_MOVIM' }),
      )?.digits,
    ).toBe('10001230620228260100');
    expect(publicCollectionKey('TJSP', '123', { b: 2, a: 1 })).toBe(
      publicCollectionKey('TJSP', '123', { a: 1, b: 2 }),
    );
  });
});
