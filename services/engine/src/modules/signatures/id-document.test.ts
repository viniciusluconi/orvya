import { describe, expect, it } from 'vitest';
import { classifyIdText, idPhotoProblem, ID_ANALYSIS_VERSION, type IdDocumentAnalysis } from './id-document';

/** Textos lidos pelo OCR em espécimes oficiais (com erros de leitura típicos). */
const CNH_FRONT = `REPUBLICA FEDERATIVA DO BRASIL MINISTERIO DOS TRANSPORTES
CARTEIRA NACIONAL DE HABILITAÇÃO / DRIVER LICENSE / PERMISO DE CONDUCCIÓN
2 e 1 NOME E SOBRENOME  4a DATA EMISSÃO  4c DOC. IDENTIDADE / ÓRG. EMISSOR / UF 4d CPF 529.982.247-25`;
const CIN_FRONT = `REPÚBLICA FEDERATIVA DO BRASIL GOVERNO FEDERAL CARTEIRA DE IDENTIDADE Nome / Name
Registro Geral - CPF / Personal Number Sexo / Sex Data de Nascimento / Date of Birth Nacionalidade`;
const RG_BACK = `VÁLIDA EM TODO O TERRITÓRIO NACIONAL REGISTRO GERAL DATA DE EXPEDIÇÃO NOME FILIACÃO
NATURALIDADE DATA DE NASCIMENTO DOC. ORIGEM CPF ASSINATURA DO DIRETOR LEI Nº 7.116 DE 29/08/83`;
const CNH_BACK = 'OBSERVAÇÕES ASSINATURA DO PORTADOR LOCAL BRASILIA-DISTRITO FEDERAL DEPARTAMENTO NACIONAL DE TRANSITO';
const CONTRACT = `CONTRATO DE PRESTAÇÃO DE SERVIÇOS. FULANO DE TAL, brasileiro, casado, portador do RG nº 12.345
SSP/SP e inscrito no CPF sob o nº 529.982.247-25, nome completo, residente no Brasil, pagará os honorários.`;

const analysis = (text: string, face: boolean): IdDocumentAnalysis => {
  const c = classifyIdText(text);
  return { version: ID_ANALYSIS_VERSION, kind: c.kind, keywords: c.keywords, cpfs: c.cpfs, mrz: c.mrz, score: c.score, face, faceScore: face ? 0.99 : 0.1, rotation: 0 };
};

describe('classifyIdText', () => {
  it('reconhece CNH, CIN e RG, com CPF válido', () => {
    expect(classifyIdText(CNH_FRONT)).toMatchObject({ kind: 'CNH', cpfs: ['52998224725'] });
    expect(classifyIdText(CIN_FRONT).kind).toBe('CIN');
    expect(classifyIdText(RG_BACK).kind).toBe('RG');
  });
  it('tolera um caractere trocado pelo OCR', () => {
    expect(classifyIdText('REPUBL1CA FEDERATlVA HABILITACA0 CARTEIRA').keywords).toEqual(
      expect.arrayContaining(['REPUBLICA', 'FEDERATIVA', 'HABILITACAO']),
    );
  });
  it('lê a zona MRZ e ignora CPF inválido', () => {
    const c = classifyIdText('PASSAPORTE P<BRASOBRENOME<<NOME<<<<<<<<< 111.111.111-12');
    expect(c).toMatchObject({ kind: 'PASSPORT', mrz: true, cpfs: [] });
  });
  it('não confunde a qualificação de um contrato com um documento', () => {
    expect(classifyIdText(CONTRACT).kind).toBeNull();
    expect(classifyIdText('').kind).toBeNull();
  });
});

describe('idPhotoProblem', () => {
  it('aceita a frente com rosto e texto de documento', () => {
    expect(idPhotoProblem(analysis(CNH_FRONT, true), 'FRONT')).toBeNull();
    expect(idPhotoProblem(analysis(CIN_FRONT, true), 'FRONT')).toBeNull();
  });
  it('exige o rosto na frente', () => {
    expect(idPhotoProblem(analysis(CNH_FRONT, false), 'FRONT')).toMatch(/sua foto/);
  });
  it('recusa selfie, foto qualquer e página de contrato', () => {
    expect(idPhotoProblem(analysis('', true), 'FRONT')).toMatch(/rosto, mas não um documento/);
    expect(idPhotoProblem(analysis('', false), 'BACK')).toMatch(/verso/);
    expect(idPhotoProblem(analysis(CONTRACT, false), 'BACK')).toMatch(/verso/);
  });
  it('recusa a frente enviada como verso', () => {
    expect(idPhotoProblem(analysis(CNH_FRONT, true), 'BACK')).toMatch(/frente do documento/);
  });
  it('aceita o verso só com os campos de dados', () => {
    expect(idPhotoProblem(analysis(RG_BACK, false), 'BACK')).toBeNull();
    expect(idPhotoProblem(analysis(CNH_BACK, false), 'BACK')).toBeNull();
  });
  it('confere o CPF lido com o do signatário', () => {
    expect(idPhotoProblem(analysis(CNH_FRONT, true), 'FRONT', '52998224725')).toBeNull();
    expect(idPhotoProblem(analysis(CNH_FRONT, true), 'FRONT', '11144477735')).toMatch(/CPF/);
  });
});
