import { describe, expect, it } from 'vitest';
import { Document, Header, Packer, Paragraph, TextRun } from 'docx';
import PizZip from 'pizzip';
import { assertPassiveDocx, fillDocx, inspectDocx, DocxReadError, DocxVariablesError } from './docx';

const template = () => Packer.toBuffer(new Document({ sections: [{ headers: { default: new Header({ children: [new Paragraph('${Nome_escritório}')] }) }, children: [new Paragraph({ children: [new TextRun({ text: '${Nome_', bold: true }), new TextRun('pessoa} / ${Valor_acordado}')] })] }] }));
describe('gerador DOCX importado da origem', () => {
  it('reconhece variáveis divididas pelo Word e preserva cabeçalho e formatação', async () => {
    const bytes = await template();
    const result = inspectDocx(bytes);
    expect(result.variables).toEqual(expect.arrayContaining(['Nome_pessoa', 'Nome_escritório', 'Valor_acordado']));
    expect(result.custom).toEqual(['Valor_acordado']);
    const generated = new PizZip(await fillDocx(bytes, new Map([['Nome_pessoa', 'Maria & João'], ['Nome_escritório', 'Escritório'], ['Valor_acordado', 'R$ 120,00']]), async () => null));
    const body = generated.file('word/document.xml')!.asText();
    expect(body).toContain('Maria &amp; João');
    expect(body).toContain('R$ 120,00');
    expect(body).toContain('<w:b');
    expect(body).not.toContain('${');
    expect(generated.file('word/header1.xml')!.asText()).toContain('Escritório');
  });
  it('recusa arquivos inválidos, laços e relacionamentos externos ativos', async () => {
    expect(() => inspectDocx(Buffer.from('não é Word'))).toThrow(DocxReadError);
    const loop = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('${#pessoas}${Nome_pessoa}${/pessoas}')] }] }));
    expect(() => inspectDocx(loop)).toThrow(DocxVariablesError);
    const zip = new PizZip(await template());
    const path = 'word/_rels/document.xml.rels';
    zip.file(path, zip.file(path)!.asText().replace('</Relationships>', '<Relationship Id="bad" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" TargetMode="External" Target="https://example.com/image"/></Relationships>'));
    expect(() => inspectDocx(zip.generate({ type: 'nodebuffer' }))).toThrow(DocxReadError);
  });
  it('não lê propriedades herdadas e mantém campos vazios em branco', async () => {
    const bytes = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('${constructor} ${Nome_pessoa}')] }] }));
    const result = new PizZip(await fillDocx(bytes, new Map(), async () => null)).file('word/document.xml')!.asText();
    expect(result).not.toContain('function');
    expect(result).not.toContain('undefined');
    expect(result).not.toContain('${');
  });
  describe('só pacote Word passivo chega ao conversor', () => {
    const blank = () => Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('Contrato')] }] }));
    const edit = async (change: (zip: PizZip) => void) => {
      const zip = new PizZip(await blank());
      change(zip);
      return zip.generate({ type: 'nodebuffer' });
    };
    const types = (zip: PizZip, part: string) => zip.file('[Content_Types].xml', zip.file('[Content_Types].xml')!.asText().replace('</Types>', `${part}</Types>`));
    const rels = 'word/_rels/document.xml.rels';
    const relation = (zip: PizZip, target: string) => zip.file(rels, zip.file(rels)!.asText().replace('</Relationships>', `<Relationship Id="rX" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="${target}"/></Relationships>`));
    const includeField = '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:instrText>INCLUDETEXT "file:///proc/self/environ"</w:instrText></w:r></w:p></w:hdr>';

    it('aceita o pacote gerado normalmente', async () => {
      await expect(blank().then(assertPassiveDocx)).resolves.toBeUndefined();
    });
    it('recusa pacote sem [Content_Types].xml', async () => {
      const bytes = await edit((zip) => { zip.remove('[Content_Types].xml'); });
      expect(() => assertPassiveDocx(bytes)).toThrow(DocxReadError);
    });
    it('recusa quando o documento principal não é WordprocessingML', async () => {
      const bytes = await edit((zip) => {
        zip.file('[Content_Types].xml', zip.file('[Content_Types].xml')!.asText().replace('wordprocessingml.document.main+xml', 'spreadsheetml.sheet.main+xml'));
      });
      expect(() => assertPassiveDocx(bytes)).toThrow(DocxReadError);
    });
    it.each(['mimetype', 'content.xml', 'META-INF/manifest.xml'])('recusa ODF disfarçado com %s', async (part) => {
      const bytes = await edit((zip) => { zip.file(part, 'application/vnd.oasis.opendocument.text'); });
      expect(() => assertPassiveDocx(bytes)).toThrow(DocxReadError);
    });
    it('analisa a parte alcançada por relação mesmo fora do [Content_Types].xml', async () => {
      const bytes = await edit((zip) => { zip.file('word/oculto.dat', includeField); relation(zip, 'oculto.dat'); });
      expect(() => assertPassiveDocx(bytes)).toThrow(DocxReadError);
      const utf16 = await edit((zip) => { zip.file('word/oculto.dat', Buffer.from(`\uFEFF${includeField}`, 'utf16le')); relation(zip, 'oculto.dat'); });
      expect(() => assertPassiveDocx(utf16)).toThrow(DocxReadError);
    });
    it('não recusa desenho VML antigo nem imagem alcançados por relação', async () => {
      const bytes = await edit((zip) => {
        types(zip, '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>');
        zip.file('word/desenho.vml', '<xml><v:shape><br></v:shape>');
        relation(zip, 'desenho.vml');
        zip.file('word/media/imagem.png', Buffer.from('89504e470d0a1a0a', 'hex'));
      });
      expect(() => assertPassiveDocx(bytes)).not.toThrow();
    });
  });
});
