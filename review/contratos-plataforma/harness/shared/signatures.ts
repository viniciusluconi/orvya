const plural = (one: string, many: string, n: number) => (n === 1 ? one : many);

/**
 * Assinatura digital (módulo de plano `SIGNATURES`): regras e textos usados no cliente e no
 * servidor. O fluxo de envelope é o do ODSign (rascunho → envio → assinaturas → PDF final selado);
 * a orquestração fica em `src/server/signatures/`.
 */

/**
 * Declaração aceita pelo signatário (ODSign). A versão e o SHA-256 do texto
 * ficam no signatário e na trilha; um texto novo exige uma versão nova.
 */
export const SIGNATURE_CONSENT_VERSION = '2026-10-20';
export const SIGNATURE_CONSENT_TEXT =
  'Conferi o documento apresentado e concordo em assiná-lo eletronicamente nesta plataforma. Declaro que os dados informados são verdadeiros e autorizo o registro do meu IP, do navegador, da data, da hora e, se eu permitir no navegador, da minha localização como evidências desta assinatura.';

/**
 * Localização do signatário ao assinar, pedida pelo navegador (opcional): a pessoa pode negar, e a
 * assinatura segue com a situação registrada. As coordenadas vêm do próprio aparelho (GPS ou rede) e
 * valem como evidência complementar; não há conversão em endereço por serviço externo.
 */
export const SIGNATURE_LOCATION_STATUSES = ['GRANTED', 'DENIED', 'UNAVAILABLE', 'TIMEOUT', 'UNSUPPORTED'] as const;
export type SignatureLocationStatusValue = (typeof SIGNATURE_LOCATION_STATUSES)[number];
export const SIGNATURE_LOCATION_STATUS_LABELS: Record<SignatureLocationStatusValue, string> = {
  GRANTED: 'Autorizada',
  DENIED: 'Não autorizada pelo signatário',
  UNAVAILABLE: 'Indisponível no aparelho',
  TIMEOUT: 'Não obtida a tempo',
  UNSUPPORTED: 'Navegador sem suporte',
};
/** Espera máxima pela posição antes de assinar sem ela. */
export const SIGNATURE_LOCATION_TIMEOUT_MS = 10_000;

/** Prazo padrão e máximo dos links, em dias. */
export const SIGNATURE_DEFAULT_EXPIRES_DAYS = 30;
/**
 * Envelope 'parado': aguardando assinaturas (`IN_PROGRESS`) e enviado há mais destes dias. A mesma
 * regra conta na Área de trabalho ('Precisa de atenção') e filtra a lista (`/assinaturas?parados=1`).
 */
export const SIGNATURE_STALLED_DAYS = 7;
export const SIGNATURE_MAX_EXPIRES_DAYS = 90;

/** Arquivo de origem (PDF ou DOCX) e PDF preparado. */
export const SIGNATURE_MAX_BYTES = 25 * 1024 * 1024;
/**
 * Documentos de um envelope: o signatário lê as páginas em sequência e assina uma vez; cada documento
 * gera a sua via selada. O limite de páginas vale para o envelope inteiro.
 */
export const SIGNATURE_MAX_DOCUMENTS = 5;
/**
 * Soma dos documentos de um envelope, para o PDF lido pelo signatário continuar leve. Arquivos enviados
 * na mesma requisição têm o teto de `UPLOAD_MAX_TOTAL_BYTES`; o restante vem dos documentos do Orvya.
 */
export const SIGNATURE_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
export const SIGNATURE_MAX_PAGES = 500;
export const SIGNATURE_MAX_SIGNERS = 20;
export const SIGNATURE_MAX_FIELDS = 300;

/**
 * Descrição que o formulário do envelope (`envelope-form.tsx`) dá ao PDF enviado do computador.
 * O serializador de documentos (`server/documents/documents.ts`) reconhece por ela o documento
 * gerado pela Assinatura digital e mostra o nome do envelope no lugar do nome do arquivo.
 */
export const SIGNATURE_UPLOAD_DESCRIPTION = 'Enviado para assinatura';

/** Imagem da assinatura ou da rubrica (PNG desenhado ou digitado, 600 × 200 px no navegador). */
export const SIGNATURE_IMAGE_MAX_BYTES = 200 * 1024;
/** Lado máximo do PNG da assinatura ou da rubrica, conferido pelo `IHDR` antes de aceitar. */
export const SIGNATURE_IMAGE_MAX_SIDE = 2000;

/**
 * Foto do documento pessoal (frente e verso), quando o escritório exige do signatário. A página só
 * captura pela câmera, recortando a moldura do documento em JPEG até `SIGNATURE_ID_PHOTO_MAX_EDGE`
 * px (sem metadados da câmera, como a localização); o servidor aceita JPEG ou PNG até o limite.
 * O servidor confere cada lado (OCR + rosto): a frente precisa mostrar a foto do titular e o texto de
 * um documento; o CPF lido precisa ser o do signatário. Não consulta bases oficiais. Com a foto, a
 * assinatura desenhada é dispensada.
 */
export const SIGNATURE_ID_PHOTO_MAX_BYTES = 4 * 1024 * 1024;
export const SIGNATURE_ID_PHOTO_MAX_EDGE = 2000;
/**
 * Lado máximo da foto em PNG aceita pelo servidor (o JPEG entra no PDF sem decodificar os pixels):
 * o pdf-lib decodifica o PNG ao selar no worker, com memória proporcional aos lados declarados.
 */
export const SIGNATURE_ID_PHOTO_PNG_MAX_SIDE = 4096;
export const SIGNATURE_ID_PHOTO_SIDES = ['FRONT', 'BACK'] as const;
export type SignatureIdPhotoSideValue = (typeof SIGNATURE_ID_PHOTO_SIDES)[number];
export const SIGNATURE_ID_PHOTO_SIDE_LABELS: Record<SignatureIdPhotoSideValue, string> = {
  FRONT: 'Frente',
  BACK: 'Verso',
};
/** Tipo de documento reconhecido na foto. */
export const SIGNATURE_ID_DOCUMENT_LABELS: Record<string, string> = {
  CNH: 'CNH',
  CIN: 'Carteira de Identidade Nacional',
  RG: 'RG',
  PASSPORT: 'Passaporte',
  RNE: 'RNE/CRNM',
  PROFESSIONAL: 'Carteira profissional',
  OTHER: 'Documento de identificação',
};

/** Código por e-mail: alfabeto sem caracteres ambíguos. */
export const SIGNATURE_CODE_LENGTH = 6;
export const SIGNATURE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Token do link `/assinar/{token}` (base64url de 32 bytes). */
export const SIGNATURE_TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;
/** Código público de verificação impresso no PDF (12 caracteres do alfabeto acima). */
export const SIGNATURE_PUBLIC_CODE_RE = /^[A-Z2-9]{12}$/;

export const SIGNATURE_DELIVERIES = ['LINK', 'EMAIL'] as const;
export type SignatureDeliveryValue = (typeof SIGNATURE_DELIVERIES)[number];
/** Novos signatários: o escritório copia e entrega o link, sem convite automático. */
export const SIGNATURE_DEFAULT_DELIVERY: SignatureDeliveryValue = 'LINK';
export const SIGNATURE_DELIVERY_LABELS: Record<SignatureDeliveryValue, string> = {
  EMAIL: 'Convite por e-mail',
  LINK: 'Vou enviar o link',
};

export const SIGNATURE_ENVELOPE_STATUSES = [
  'DRAFT',
  'IN_PROGRESS',
  'COMPLETED',
  'REFUSED',
  'CANCELED',
  'EXPIRED',
] as const;
export type SignatureEnvelopeStatusValue = (typeof SIGNATURE_ENVELOPE_STATUSES)[number];
export const SIGNATURE_ENVELOPE_STATUS_LABELS: Record<SignatureEnvelopeStatusValue, string> = {
  DRAFT: 'Rascunho',
  IN_PROGRESS: 'Aguardando assinaturas',
  COMPLETED: 'Concluído',
  REFUSED: 'Recusado',
  CANCELED: 'Cancelado',
  EXPIRED: 'Expirado',
};

export const SIGNATURE_SIGNER_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Rascunho',
  WAITING_TURN: 'Aguardando a vez',
  INVITED: 'Link disponível',
  VIEWED: 'Abriu o documento',
  SIGNED: 'Assinou',
  REFUSED: 'Recusou',
};

export const SIGNATURE_SEAL_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Gerando o PDF assinado',
  READY: 'PDF assinado disponível',
  FAILED: 'Falha ao gerar o PDF assinado',
};

export const SIGNATURE_FIELD_TYPES = [
  'SIGNATURE',
  'INITIALS',
  'DATE_SIGNED',
  'FULL_NAME',
  'CPF',
  'TEXT',
] as const;
export type SignatureFieldTypeValue = (typeof SIGNATURE_FIELD_TYPES)[number];
export const SIGNATURE_FIELD_LABELS: Record<SignatureFieldTypeValue, string> = {
  SIGNATURE: 'Assinatura',
  INITIALS: 'Rubrica',
  DATE_SIGNED: 'Data da assinatura',
  FULL_NAME: 'Nome',
  CPF: 'CPF',
  TEXT: 'Texto',
};
/** Tamanho inicial de cada campo, em pontos (ODSign, `coordenadas.ts › TAMANHO_PADRAO`). */
export const SIGNATURE_FIELD_DEFAULT_SIZE: Record<SignatureFieldTypeValue, { w: number; h: number }> = {
  SIGNATURE: { w: 170, h: 50 },
  INITIALS: { w: 60, h: 34 },
  DATE_SIGNED: { w: 100, h: 20 },
  FULL_NAME: { w: 170, h: 20 },
  CPF: { w: 110, h: 20 },
  TEXT: { w: 170, h: 20 },
};

/** Campos preenchidos pelo próprio sistema (sem ação do signatário). */
export const SIGNATURE_AUTO_FIELDS: readonly SignatureFieldTypeValue[] = ['DATE_SIGNED', 'FULL_NAME'];

/** Recusa: motivos da lista do ODSign (`MOTIVOS_RECUSA`), com comentário em 'Outro motivo'. */
export const SIGNATURE_REFUSAL_REASONS = [
  'Não reconheço este documento',
  'O conteúdo está incorreto',
  'Não sou a pessoa indicada',
  'Prefiro assinar de outra forma',
  'Outro motivo',
] as const;

/** Cota mensal atingida, com o número concordando. */
export function signatureSendsLimitMessage(max: number): string {
  if (max === 0)
    return 'Seu plano não inclui envios pela Assinatura digital. Fale com o administrador do Orvya.';
  return `Seu plano permite ${max} ${plural('envio', 'envios', max)} pela Assinatura digital por mês. Aguarde o próximo mês ou fale com o administrador do Orvya.`;
}

/** 'f***@d***.com' para os PDFs e a verificação pública. */
export function maskEmail(email: string): string {
  const [user, domain = ''] = email.split('@');
  const [host, ...rest] = domain.split('.');
  const mask = (v: string) => (v ? `${v[0]}${'*'.repeat(Math.max(2, v.length - 1))}` : '');
  return `${mask(user ?? '')}@${mask(host ?? '')}${rest.length ? `.${rest.join('.')}` : ''}`;
}

/** '***.456.789-**' para os PDFs e a verificação pública. */
export function maskCpfDigits(cpf: string): string {
  const d = cpf.replace(/\D/g, '');
  if (d.length !== 11) return 'não informado';
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

const NAME_PARTICLES = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);

/** 'Maria da Silva Souza' → 'Maria S. S.' para a verificação pública (sem as partículas). */
export function maskName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] ?? '';
  const rest = parts.slice(1).filter((p) => !NAME_PARTICLES.has(p.toLowerCase()));
  return [parts[0], ...rest.map((p) => `${p[0]!.toUpperCase()}.`)].join(' ');
}

/** Texto do convite para compartilhar o link (WhatsApp ou outro aplicativo). */
export function signatureShareText(input: { signerName: string; officeName: string; title: string; link: string }): string {
  return `Olá, ${input.signerName}. ${input.officeName} enviou "${input.title}" para você assinar eletronicamente: ${input.link}`;
}
