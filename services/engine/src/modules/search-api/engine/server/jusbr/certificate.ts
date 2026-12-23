import { createPrivateKey, createSign, X509Certificate } from 'node:crypto';
import { formatInTimeZone } from 'date-fns-tz';
import forge from 'node-forge';
import { APP_TIMEZONE } from '../../lib/dates';
import { JUSBR_MAX_PFX_BYTES } from '../../lib/jusbr';

/**
 * Certificado digital (A1, arquivo .pfx/.p12) da conta da plataforma no SSO do PJe, cadastrado em
 * Painel › API Buscas › JUS.BR. O arquivo é aberto só ao salvar (`readPfx`, com `node-forge`, que
 * lê os formatos antigos do PKCS#12: 3DES e RC2 dos certificados ICP-Brasil, além de AES); a senha
 * do arquivo não é guardada. Ficam nos segredos cifrados da integração a chave privada (PEM PKCS#8)
 * e a cadeia já codificada como `PkiPath`, e no `config` só os dados públicos do card
 * (`CertificateInfo`). O login (`session.ts`) usa apenas `node:crypto` (`signChallenge`).
 */

/**
 * Algoritmo da assinatura do desafio do login por certificado. A tarefa `sso.autenticador` do
 * PJeOffice usa MD5withRSA quando o servidor não informa `algoritmoAssinatura`, e o SSO do PJe não
 * informa: é o que o SSO confere.
 */
const CHALLENGE_ALGORITHM = 'RSA-MD5';

/** Arquivo recusado ao salvar; `field` é o campo do card que recebe a mensagem. */
export class CertificateFileError extends Error {
  constructor(
    message: string,
    readonly field: 'certificate' | 'certificatePassword' = 'certificate',
  ) {
    super(message);
    this.name = 'CertificateFileError';
  }
}

/** Dados públicos do certificado, mostrados no card (sem chave nem cadeia). */
export type CertificateInfo = {
  /** Nome do titular (CN sem o CPF/CNPJ). */
  holder: string;
  /** CPF (e-CPF) ou CNPJ (e-CNPJ) do titular, sem máscara, quando o CN o traz. */
  document: string | null;
  issuer: string;
  validFrom: string;
  validTo: string;
  /** SHA-256 do certificado do titular, em hexadecimal. */
  fingerprint: string;
};

export type CertificateCredentials = {
  /** Chave privada RSA em PEM (PKCS#8). */
  privateKey: string;
  /** Cadeia em base64 no formato `PkiPath` (da raiz para o titular), como o PJeOffice envia. */
  certChain: string;
  info: CertificateInfo;
};

function derOf(certificate: forge.pki.Certificate): Buffer {
  return Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(certificate)).getBytes(), 'binary');
}

/** Comprimento DER de `length` bytes. */
function derLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

/** `PkiPath ::= SEQUENCE OF Certificate`, com o certificado mais próximo da raiz primeiro. */
function pkiPath(chain: Buffer[]): Buffer {
  const body = Buffer.concat([...chain].reverse());
  return Buffer.concat([Buffer.from([0x30]), derLength(body.length), body]);
}

/** Titular primeiro; depois quem emitiu cada um, enquanto o arquivo trouxer. */
function orderChain(leaf: X509Certificate, others: X509Certificate[]): X509Certificate[] {
  const chain = [leaf];
  const pending = others.filter((cert) => cert.fingerprint256 !== leaf.fingerprint256);
  for (;;) {
    const last = chain[chain.length - 1];
    if (last.subject === last.issuer) break; // raiz
    const index = pending.findIndex((cert) => last.checkIssued(cert));
    if (index < 0) break;
    chain.push(pending.splice(index, 1)[0]);
  }
  return chain;
}

function commonName(distinguishedName: string): string {
  const line = distinguishedName.split('\n').find((part) => part.startsWith('CN='));
  return line ? line.slice(3).trim() : distinguishedName.replace(/\n/g, ', ');
}

/**
 * Dados do card. Na ICP-Brasil o CN é "NOME:CPF" (e-CPF) ou "RAZÃO SOCIAL:CNPJ" (e-CNPJ); sem o
 * documento no CN, o titular fica só com o nome.
 */
export function certificateInfo(certificate: X509Certificate): CertificateInfo {
  const name = commonName(certificate.subject);
  const match = name.match(/^(.*?):(\d{11}|[0-9A-Z]{12}\d{2})$/);
  return {
    holder: (match ? match[1] : name).trim(),
    document: match ? match[2] : null,
    issuer: commonName(certificate.issuer),
    validFrom: new Date(certificate.validFrom).toISOString(),
    validTo: new Date(certificate.validTo).toISOString(),
    fingerprint: certificate.fingerprint256.replace(/:/g, '').toLowerCase(),
  };
}

/**
 * Abre o .pfx (base64) com a senha e devolve a chave e a cadeia prontas para o login. Recusa
 * arquivo sem chave, chave que não é RSA (o PJeOffice só assina com RSA), chave de outro
 * certificado e certificado vencido.
 */
export function readPfx(base64: string, password: string): CertificateCredentials {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0) throw new CertificateFileError('Escolha o arquivo do certificado.');
  if (bytes.length > JUSBR_MAX_PFX_BYTES)
    throw new CertificateFileError('O arquivo do certificado é grande demais.');

  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(bytes.toString('binary'));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/mac|password|decrypt/i.test(message))
      throw new CertificateFileError('Senha do certificado incorreta.', 'certificatePassword');
    throw new CertificateFileError('Arquivo inválido: envie o certificado A1 em .pfx ou .p12.');
  }

  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ??
      []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ];
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
  const forgeKey = keyBags.find((bag) => bag.key)?.key;
  if (!forgeKey)
    throw new CertificateFileError(
      keyBags.length > 0
        ? 'A chave do certificado não é RSA: o login do PJe não aceita este certificado.'
        : 'O arquivo não tem a chave privada. Exporte o certificado com a chave.',
    );

  const privateKey = createPrivateKey(forge.pki.privateKeyToPem(forgeKey));
  const certificates = certBags.flatMap((bag) => (bag.cert ? [new X509Certificate(derOf(bag.cert))] : []));
  const leaf = certificates.find((cert) => cert.checkPrivateKey(privateKey));
  if (!leaf)
    throw new CertificateFileError(
      'O arquivo não tem o certificado da chave privada. Exporte o certificado completo.',
    );
  if (Date.parse(leaf.validTo) <= Date.now())
    throw new CertificateFileError(
      `Certificado vencido em ${formatInTimeZone(new Date(leaf.validTo), APP_TIMEZONE, 'dd/MM/yyyy')}.`,
    );

  const chain = orderChain(leaf, certificates);
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    certChain: pkiPath(chain.map((cert) => cert.raw)).toString('base64'),
    info: certificateInfo(leaf),
  };
}

/** Assinatura (base64) do desafio da página de login, como a tarefa `sso.autenticador` do PJeOffice. */
export function signChallenge(privateKey: string, message: string): string {
  return createSign(CHALLENGE_ALGORITHM).update(message, 'utf8').sign(privateKey).toString('base64');
}
