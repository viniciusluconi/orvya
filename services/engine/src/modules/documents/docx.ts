// Origem: viniciusluconi/orvya, develop @ 3cf8ee725d7e207e34e8d90ce2894561ddd2ceb1.
import { DOMParser } from "@xmldom/xmldom";
import { posix } from "node:path";
import { inflateRawSync } from "node:zlib";
import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";
import { DOCUMENT_VARIABLE_NAMES, isCustomVariableName, LOGO_VARIABLE } from '@orvya/shared';

/**
 * Modelos de documento em .docx, com `docxtemplater` + `pizzip` e os
 * delimitadores `${` e `}`. O nome da variável é lido como está (aceita acentos e "/", ex.:
 * `${CPF/CNPJ_pessoa}`); variável sem valor vira texto vazio. Além das variáveis de `DOCUMENT_VARIABLE_GROUPS`,
 * nome fora da lista vira variável própria do modelo (05/10/2026); laço, XML, chave sem fechar e
 * nome inválido são recusados.
 */

export const DOCX_READ_ERROR_MESSAGE =
  "Não foi possível ler este arquivo .docx.";

/** O arquivo não é um .docx válido (zip corrompido ou sem `word/document.xml`). */
export class DocxReadError extends Error {
  constructor() {
    super(DOCX_READ_ERROR_MESSAGE);
    this.name = "DocxReadError";
  }
}

/** Variáveis desconhecidas ou mal escritas, como aparecem no arquivo (ex.: `${Nome_cliente}`). */
export class DocxVariablesError extends Error {
  constructor(readonly invalid: string[]) {
    super(`Variáveis não reconhecidas: ${invalid.join(", ")}`);
    this.name = "DocxVariablesError";
  }
}

const DELIMITERS = { start: "${", end: "}" };

type Part = Docxtemplater.DXT.Part;

function collectPlaceholders(parts: Part[], found: Part[]): void {
  for (const part of parts) {
    if (part.type === "placeholder") found.push(part);
    if (part.subparsed) collectPlaceholders(part.subparsed, found);
  }
}

type TemplateErrorProperties = {
  id?: string;
  xtag?: string;
  context?: string;
  openingtag?: string;
  closingtag?: string;
  pair?: { left?: string; right?: string };
  errors?: { properties?: TemplateErrorProperties }[];
};

/** Primeira palavra do trecho a partir de `${` (variável sem a chave de fechamento). */
function unclosedToken(context: string | undefined): string {
  const word = (context ?? "").trim().split(/\s+/)[0] ?? "";
  return word.length > 40 ? `${word.slice(0, 40)}…` : word || "${";
}

/** Texto de cada variável mal escrita, como aparece no arquivo, a partir do erro do docxtemplater. */
function invalidTokens(item: TemplateErrorProperties): string[] | null {
  const tag = (item.xtag ?? "").trim();
  switch (item.id) {
    case "unclosed_tag":
    case "duplicate_open_tag":
      return [unclosedToken(item.context)];
    case "unclosed_loop":
    case "loop_position_invalid":
      return [`\${#${tag}}`];
    case "unopened_loop":
      return [`\${/${tag}}`];
    case "closing_tag_does_not_match_opening_tag":
      return [`\${#${item.openingtag ?? ""}}`, `\${/${item.closingtag ?? ""}}`];
    case "unbalanced_loop_tags":
      return [
        `\${#${item.pair?.left ?? ""}}`,
        `\${/${item.pair?.right ?? ""}}`,
      ];
    case "raw_xml_tag_should_be_only_text_in_paragraph":
      return [`\${@${tag}}`];
    default:
      return null;
  }
}

/** Variáveis mal escritas a partir dos erros de compilação; `null` se o erro for outro. */
function invalidFromTemplateError(error: unknown): string[] | null {
  const properties = (error as { properties?: TemplateErrorProperties })
    .properties;
  if (!properties) return null;
  const errors = properties.errors?.length
    ? properties.errors.map((item) => item.properties ?? {})
    : [properties];
  const invalid: string[] = [];
  for (const item of errors) {
    const tokens = invalidTokens(item);
    if (!tokens) return null;
    invalid.push(...tokens);
  }
  return invalid.length > 0 ? invalid : null;
}

/**
 * Limites do conteúdo descompactado (zip bomb): o arquivo enviado tem no máximo 10 MB, mas
 * descompactado poderia chegar a gigabytes e derrubar o processo ao compilar ou preencher.
 */
const MAX_ZIP_ENTRIES = 2000;
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
/** Método de compressão "deflate" no cabeçalho do zip (2 bytes, little-endian). */
const DEFLATE = "\x08\x00";

/** Dados internos de cada entrada do `pizzip` (descompactados só quando lidos). */
type ZipEntryData = {
  uncompressedSize?: number;
  compressionMethod?: string | null;
  getCompressedContent?: () => Uint8Array | string;
};

/**
 * Confere os tamanhos antes de qualquer leitura: quantidade de entradas, tamanho declarado de
 * cada uma e do total. O tamanho declarado pode mentir: cada entrada comprimida é descompactada
 * com teto (`maxOutputLength`), e a que passar do declarado é recusada.
 */
function assertSafeZip(zip: PizZip): void {
  const entries = Object.values(zip.files);
  if (entries.length > MAX_ZIP_ENTRIES) throw new DocxReadError();
  let total = 0;
  for (const entry of entries) {
    const data = (entry as unknown as { _data?: ZipEntryData })._data;
    if (!data || typeof data !== "object") continue;
    const size = data.uncompressedSize ?? 0;
    total += size;
    if (size < 0 || size > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES)
      throw new DocxReadError();
    if (data.compressionMethod === DEFLATE && data.getCompressedContent) {
      const compressed = data.getCompressedContent();
      try {
        inflateRawSync(
          typeof compressed === "string"
            ? Buffer.from(compressed, "binary")
            : compressed,
          { maxOutputLength: Math.max(size, 1) },
        );
      } catch {
        throw new DocxReadError();
      }
    }
  }
}

function openZip(buffer: Buffer): PizZip {
  let zip: PizZip;
  try {
    zip = new PizZip(buffer);
  } catch {
    throw new DocxReadError();
  }
  assertSafeZip(zip);
  assertWordPackage(zip);
  assertPassivePackage(zip);
  if (!zip.file("word/document.xml")) throw new DocxReadError();
  return zip;
}

/** Validate a document before conversion without interpreting its text as template variables. */
export function assertPassiveDocx(buffer: Buffer): void {
  openZip(buffer);
}

/**
 * Compila o modelo e confere as variáveis. Devolve o documento pronto para preencher, os nomes
 * encontrados (sem repetição, na ordem do arquivo) e, entre eles, os das variáveis próprias.
 * Lança `DocxReadError` ou `DocxVariablesError`.
 */
function compileTemplate(buffer: Buffer): {
  doc: Docxtemplater<PizZip>;
  variables: string[];
  custom: string[];
} {
  const zip = openZip(buffer);
  const placeholders: Part[] = [];
  let doc: Docxtemplater<PizZip>;
  try {
    doc = new Docxtemplater(zip, {
      delimiters: DELIMITERS,
      // Chave "}" solta no texto não é variável.
      syntax: { allowUnopenedTag: true },
      linebreaks: true,
      paragraphLoop: false,
      // Só valores próprios do mapa: nome como "constructor" não lê o protótipo.
      parser: (tag) => ({
        get: (scope: Record<string, unknown>) =>
          Object.hasOwn(scope, tag.trim()) ? scope[tag.trim()] : undefined,
      }),
      nullGetter: () => "",
      modules: [
        {
          name: "OrvyaVariables",
          postparse(parsed: Part[]) {
            collectPlaceholders(parsed, placeholders);
            return parsed;
          },
        },
      ],
    });
  } catch (error) {
    const invalid = invalidFromTemplateError(error);
    if (invalid) throw new DocxVariablesError(Array.from(new Set(invalid)));
    throw new DocxReadError();
  }

  const variables = new Set<string>();
  const custom = new Set<string>();
  const invalid = new Set<string>();
  for (const part of placeholders) {
    const name = part.value.trim();
    // `part.module` marca laços (`${#…}`), XML bruto (`${@…}`) e afins: não são variáveis.
    if (part.module) invalid.add(`\${${(part.raw ?? part.value).trim()}}`);
    else if (DOCUMENT_VARIABLE_NAMES.has(name)) variables.add(name);
    else if (isCustomVariableName(name)) {
      variables.add(name);
      custom.add(name);
    } else invalid.add(`\${${(part.raw ?? part.value).trim()}}`);
  }
  if (invalid.size > 0) throw new DocxVariablesError(Array.from(invalid));
  return { doc, variables: Array.from(variables), custom: Array.from(custom) };
}

/**
 * Confere o arquivo enviado como modelo: variáveis encontradas e, entre elas, as
 * próprias do modelo, que precisam de um título.
 */
export function inspectDocx(buffer: Buffer): {
  variables: string[];
  custom: string[];
} {
  const { variables, custom } = compileTemplate(buffer);
  return { variables, custom };
}

// ---------- Logotipo do escritório (`${Logo_escritório}`) ----------

export type DocxImage = { data: Buffer; extension: "png" | "jpeg" | "gif" };

const LOGO_MARKER = "ORVYALOGOMARKER7F3A9C";
const LOGO_REL_ID = "rIdOrvyaLogo";
const EMU_PER_PX = 9525;
/** Logotipo em no máximo 6 cm × 2 cm, sem distorcer. */
const LOGO_MAX_WIDTH_EMU = 2_160_000;
const LOGO_MAX_HEIGHT_EMU = 720_000;

const IMAGE_CONTENT_TYPES: Record<DocxImage["extension"], string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
};

/** Largura e altura em pixels (PNG, JPEG ou GIF); `null` se não reconhecer. */
export function imageSize(image: DocxImage): { width: number; height: number } | null {
  const data = image.data;
  if (image.extension === "png" && data.length >= 24)
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  if (image.extension === "gif" && data.length >= 10)
    return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
  if (image.extension === "jpeg") {
    let offset = 2;
    while (offset + 9 < data.length) {
      if (data[offset] !== 0xff) return null;
      const marker = data[offset + 1];
      const length = data.readUInt16BE(offset + 2);
      const isFrame =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc;
      if (isFrame)
        return {
          height: data.readUInt16BE(offset + 5),
          width: data.readUInt16BE(offset + 7),
        };
      offset += 2 + length;
    }
  }
  return null;
}

function drawingXml(cx: number, cy: number, id: number): string {
  return (
    `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${id}" name="Logotipo do escritório"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="0" name="logotipo"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${LOGO_REL_ID}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
  );
}

const WP_NAMESPACE =
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const R_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const EMPTY_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;

/** Declara `wp` e `r` no elemento raiz da parte quando faltarem. */
function ensureNamespaces(xml: string): string {
  return xml.replace(
    /<(w:document|w:hdr|w:ftr)\b([^>]*)>/,
    (_match, tag: string, attributes: string) => {
      let next = attributes;
      if (!/\sxmlns:wp=/.test(next)) next += ` xmlns:wp="${WP_NAMESPACE}"`;
      if (!/\sxmlns:r=/.test(next)) next += ` xmlns:r="${R_NAMESPACE}"`;
      return `<${tag}${next}>`;
    },
  );
}

/**
 * Troca o marcador do logotipo por uma imagem em linha: a imagem entra em `word/media`, com a
 * relação na parte (documento, cabeçalho ou rodapé) e o tipo em `[Content_Types].xml`.
 */
function insertLogo(zip: PizZip, image: DocxImage): void {
  const size = imageSize(image);
  if (!size || size.width <= 0 || size.height <= 0) return;
  const scale = Math.min(
    1,
    LOGO_MAX_WIDTH_EMU / (size.width * EMU_PER_PX),
    LOGO_MAX_HEIGHT_EMU / (size.height * EMU_PER_PX),
  );
  const cx = Math.round(size.width * EMU_PER_PX * scale);
  const cy = Math.round(size.height * EMU_PER_PX * scale);
  const mediaName = `orvya-logotipo.${image.extension}`;
  let used = false;
  let drawingId = 9000;

  for (const file of zip.file(/^word\/(document|header\d*|footer\d*)\.xml$/)) {
    const xml = file.asText();
    if (!xml.includes(LOGO_MARKER)) continue;
    const replaced = xml.replace(
      /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g,
      (match, text: string) => {
        if (!text.includes(LOGO_MARKER)) return match;
        return text
          .split(LOGO_MARKER)
          .map((piece) => `<w:t xml:space="preserve">${piece}</w:t>`)
          .join(drawingXml(cx, cy, (drawingId += 1)));
      },
    );
    zip.file(file.name, ensureNamespaces(replaced));
    const relsName = file.name.replace(/^word\//, "word/_rels/") + ".rels";
    const rels = zip.file(relsName)?.asText() ?? EMPTY_RELS;
    if (!rels.includes(`Id="${LOGO_REL_ID}"`)) {
      zip.file(
        relsName,
        rels.replace(
          "</Relationships>",
          `<Relationship Id="${LOGO_REL_ID}" Type="${R_NAMESPACE}/image" Target="media/${mediaName}"/></Relationships>`,
        ),
      );
    }
    used = true;
  }
  if (!used) return;

  zip.file(`word/media/${mediaName}`, image.data);
  const typesFile = zip.file("[Content_Types].xml");
  const types = typesFile?.asText() ?? "";
  if (types && !new RegExp(`Extension="${image.extension}"`, "i").test(types)) {
    zip.file(
      "[Content_Types].xml",
      types.replace(
        "</Types>",
        `<Default Extension="${image.extension}" ContentType="${IMAGE_CONTENT_TYPES[image.extension]}"/></Types>`,
      ),
    );
  }
}

/**
 * Preenche o modelo com os valores (texto; quebras de linha viram quebras no Word) e o
 * logotipo, lido por `loadLogo` só quando o modelo usa `${Logo_escritório}`. Lança
 * `DocxReadError` ou `DocxVariablesError` se o arquivo não for um modelo válido.
 */
export async function fillDocx(
  template: Buffer,
  values: ReadonlyMap<string, string>,
  loadLogo: () => Promise<DocxImage | null>,
): Promise<Buffer> {
  const { doc, variables } = compileTemplate(template);
  const logo = variables.includes(LOGO_VARIABLE) ? await loadLogo() : null;
  const data: Record<string, string> = Object.fromEntries(values);
  data[LOGO_VARIABLE] = logo ? LOGO_MARKER : "";
  try {
    doc.render(data);
  } catch {
    throw new DocxReadError();
  }
  const zip = doc.getZip();
  if (logo) insertLogo(zip, logo);
  return zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
}

function parseXml(xml: string) {
  try {
    return new DOMParser({
      onError: () => {
        throw new DocxReadError();
      },
    }).parseFromString(xml, "application/xml");
  } catch {
    throw new DocxReadError();
  }
}

const WORD_MAIN_TYPE =
  /^application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.(?:document|template)\.main\+xml$/i;
const ODF_PART = /^(?:mimetype|content\.xml|meta-inf\/manifest\.xml)$/i;

/**
 * Só pacote Word: o LibreOffice detecta o formato pelo conteúdo, não pela extensão, então um ODF com
 * um `word/document.xml` a mais seria aberto como ODF, fora de todas as conferências deste arquivo.
 */
function assertWordPackage(zip: PizZip): void {
  if (Object.keys(zip.files).some((name) => ODF_PART.test(name)))
    throw new DocxReadError();
  const types = zip.file("[Content_Types].xml")?.asText();
  if (!types) throw new DocxReadError();
  const document = parseXml(types);
  // O OPC admite o tipo principal como padrão da extensão, sem `Override`.
  const defaults = document.getElementsByTagNameNS("*", "Default");
  for (let i = 0; i < defaults.length; i++) {
    const item = defaults.item(i)!;
    if (
      (item.getAttribute("Extension") ?? "").toLowerCase() === "xml" &&
      WORD_MAIN_TYPE.test(item.getAttribute("ContentType") ?? "")
    )
      return;
  }
  const overrides = document.getElementsByTagNameNS("*", "Override");
  for (let i = 0; i < overrides.length; i++) {
    const item = overrides.item(i)!;
    if (
      (item.getAttribute("PartName") ?? "").toLowerCase() ===
        "/word/document.xml" &&
      WORD_MAIN_TYPE.test(item.getAttribute("ContentType") ?? "")
    )
      return;
  }
  throw new DocxReadError();
}

/** Partes do pacote alcançadas por relações internas, com o caminho resolvido a partir do `.rels`. */
function relationshipTargets(zip: PizZip): Set<string> {
  const targets = new Set<string>();
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !/\.rels$/i.test(entry.name)) continue;
    const base = entry.name.replace(/(?:^|\/)_rels\/[^/]*$/, "");
    const relationships = parseXml(entry.asText()).getElementsByTagNameNS(
      "*",
      "Relationship",
    );
    for (let i = 0; i < relationships.length; i++) {
      const rel = relationships.item(i)!;
      if ((rel.getAttribute("TargetMode") ?? "").toLowerCase() === "external")
        continue;
      const target = rel.getAttribute("Target") ?? "";
      targets.add(
        posix.normalize(
          target.startsWith("/") ? target.slice(1) : posix.join(base, target),
        ),
      );
    }
  }
  return targets;
}

/**
 * Partes XML do pacote pelo `[Content_Types].xml` (extensão padrão ou parte declarada): o
 * documento principal pode ter outra extensão (ex.: `word/doc.dat`), então o nome não basta.
 */
function xmlPartNames(zip: PizZip): Set<string> {
  const names = new Set<string>();
  const types = zip.file("[Content_Types].xml")?.asText();
  if (!types) return names;
  const document = parseXml(types);
  const xmlType = /(?:\/|\+)xml$/i;
  const defaults = document.getElementsByTagNameNS("*", "Default");
  const xmlExtensions = new Set<string>();
  for (let i = 0; i < defaults.length; i++) {
    const item = defaults.item(i)!;
    if (xmlType.test(item.getAttribute("ContentType") ?? ""))
      xmlExtensions.add((item.getAttribute("Extension") ?? "").toLowerCase());
  }
  for (const entry of Object.values(zip.files)) {
    const extension = entry.name.split(".").pop()?.toLowerCase() ?? "";
    if (!entry.dir && xmlExtensions.has(extension)) names.add(entry.name);
  }
  const overrides = document.getElementsByTagNameNS("*", "Override");
  for (let i = 0; i < overrides.length; i++) {
    const item = overrides.item(i)!;
    if (xmlType.test(item.getAttribute("ContentType") ?? ""))
      names.add((item.getAttribute("PartName") ?? "").replace(/^\//, ""));
  }
  return names;
}

/**
 * Campos que buscam conteúdo fora do documento. INCLUDE e IMPORT são os nomes antigos de
 * INCLUDETEXT e INCLUDEPICTURE, que o Word ainda aceita.
 */
const UNSAFE_FIELD =
  /\b(?:INCLUDETEXT|INCLUDEPICTURE|INCLUDE|IMPORT|DDEAUTO|DDE|LINK|DATABASE)\b/i;

/**
 * Instrução de cada campo do documento, montada na ordem dos `w:instrText` entre o `fldChar`
 * "begin" e o "separate"/"end" do próprio campo (campos aninhados à parte), mais as de
 * `fldSimple`. Antes, as instruções de todos os campos eram coladas sem separador: um campo
 * `PAGE` seguido de `INCLUDEPICTURE "\\host\x"` virava `PAGEINCLUDEPICTURE`, que escapava da
 * fronteira de palavra de `UNSAFE_FIELD`. Dentro de um campo os trechos continuam colados, porque
 * o Word divide uma mesma palavra em vários trechos (`IN` + `CLUDETEXT`).
 */
function fieldInstructions(
  document: ReturnType<DOMParser["parseFromString"]>,
): string[] {
  const done: string[] = [];
  const open: { text: string; collecting: boolean }[] = [];
  let loose = "";
  const all = document.getElementsByTagNameNS("*", "*");
  for (let i = 0; i < all.length; i++) {
    const node = all.item(i)!;
    if (node.localName === "fldChar") {
      const type = attributeByLocalName(node, "fldCharType");
      if (type === "begin") open.push({ text: "", collecting: true });
      else if (type === "separate" && open.length)
        open[open.length - 1].collecting = false;
      else if (type === "end" && open.length) done.push(open.pop()!.text);
    } else if (node.localName === "instrText") {
      const current = open[open.length - 1];
      if (current?.collecting) current.text += node.textContent ?? "";
      else loose += ` ${node.textContent ?? ""}`;
    } else if (node.localName === "fldSimple") {
      // `fldSimple` também no namespace Strict (`w:instr` em qualquer namespace).
      done.push(attributeByLocalName(node, "instr"));
    }
  }
  // Campos sem "end" e trechos fora de campo também são conferidos.
  return [...done, ...open.map((field) => field.text), loose];
}

type AttributeOwner = {
  attributes: {
    length: number;
    item(
      index: number,
    ): { localName?: string | null; name: string; value: string } | null;
  };
};

/** Atributo pelo nome local, em qualquer namespace (transicional ou Strict). */
function attributeByLocalName(
  element: AttributeOwner,
  localName: string,
): string {
  for (let i = 0; i < element.attributes.length; i++) {
    const attribute = element.attributes.item(i);
    if (attribute && (attribute.localName ?? attribute.name) === localName)
      return attribute.value;
  }
  return "";
}

/** Recusa macros, objetos incorporados, campos que carregam conteúdo e relações externas ativas. */
function assertPassivePackage(zip: PizZip): void {
  const xmlParts = xmlPartNames(zip);
  const reached = relationshipTargets(zip);
  for (const entry of Object.values(zip.files)) {
    const name = entry.name;
    if (
      name.startsWith("/") ||
      name.includes("\\") ||
      name.split("/").includes("..") ||
      /(?:vbaProject|activeX|embeddings|customUI|altChunk)/i.test(name)
    )
      throw new DocxReadError();
    if (entry.dir) continue;
    // Partes XML pelo nome ou pelo `[Content_Types].xml`: análise completa abaixo.
    if (!/\.(?:xml|rels)$/i.test(name) && !xmlParts.has(name)) {
      // Parte não declarada que parece XML: só as conferências de texto (sem análise estrita,
      // para não recusar desenhos antigos que não são XML bem formado).
      const head = Buffer.from(entry.asUint8Array().subarray(0, 64));
      // UTF-16 passaria pelas conferências de texto sem ser lido.
      if (reached.has(name) && ["fffe", "feff"].includes(head.toString("hex", 0, 2)))
        throw new DocxReadError();
      if (/^\uFEFF?\s*</.test(head.toString("utf8"))) {
        const text = entry.asText();
        if (
          /<!DOCTYPE|<!ENTITY/i.test(text) ||
          /macroEnabled|vbaProject|oleObject|activeX/i.test(text)
        )
          throw new DocxReadError();
        // Fora do `[Content_Types].xml`, mas alcançada por relação: vale a análise completa, salvo
        // se não for XML bem formado (o VML antigo não é, e o conversor também não a leria como XML).
        if (reached.has(name)) {
          let document;
          try {
            document = parseXml(text);
          } catch {
            continue;
          }
          assertPassivePart(document);
        }
      }
      continue;
    }
    const xml = entry.asText();
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new DocxReadError();
    const document = parseXml(xml);
    if (/macroEnabled|vbaProject|oleObject|activeX/i.test(xml))
      throw new DocxReadError();
    assertPassivePart(document);
  }
}

/** Relações e campos de uma parte XML já analisada. */
function assertPassivePart(document: ReturnType<typeof parseXml>): void {
  const relationships = document.getElementsByTagNameNS("*", "Relationship");
  for (let i = 0; i < relationships.length; i++) {
    const rel = relationships.item(i)!;
    const type = rel.getAttribute("Type") ?? "";
    const target = rel.getAttribute("Target") ?? "";
    const external =
      (rel.getAttribute("TargetMode") ?? "").toLowerCase() === "external";
    if (
      /\/(?:oleObject|package|control|attachedTemplate|aFChunk)$/i.test(type)
    )
      throw new DocxReadError();
    if (external) {
      if (
        !/^(?:http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships|http:\/\/purl\.oclc\.org\/ooxml\/officeDocument\/relationships)\/hyperlink$/.test(
          type,
        )
      )
        throw new DocxReadError();
      try {
        if (!["http:", "https:"].includes(new URL(target).protocol))
          throw new DocxReadError();
      } catch {
        throw new DocxReadError();
      }
    } else if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(target))
      throw new DocxReadError();
  }
  for (const instruction of fieldInstructions(document))
    if (UNSAFE_FIELD.test(instruction)) throw new DocxReadError();
}

