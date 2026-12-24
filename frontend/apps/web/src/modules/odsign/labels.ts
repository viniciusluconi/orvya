import type { BadgeTone, IconName } from '@orvya/ui';
import type {
  AuthMethod,
  Channel,
  DocumentKind,
  EnvelopeStatus,
  FieldType,
  Folder,
  RecipientType,
} from './api';

/** Rótulos e textos de apoio iguais aos do app do ODSign (central de ajuda: docs.odsign.com.br). */

export const STATUS_LABEL: Record<EnvelopeStatus, string> = {
  created: 'Rascunho',
  sent: 'Em curso',
  delivered: 'Em curso',
  correct: 'A corrigir',
  completed: 'Concluído',
  declined: 'Recusado',
  voided: 'Anulado',
  expired: 'Expirado',
};

/** Tom do selo de estado, o mesmo na coluna Estado da lista e no topo dos detalhes do envelope. */
export const STATUS_TONE: Record<EnvelopeStatus, BadgeTone> = {
  created: 'neutral',
  sent: 'info',
  delivered: 'info',
  correct: 'warning',
  completed: 'success',
  declined: 'danger',
  voided: 'neutral',
  expired: 'warning',
};

/** Situação escolhida no filtro da lista: o `folder` da API, sem Todos (filtro vazio) e sem Ação necessária. */
export type Situation = Exclude<Folder, 'all' | 'action'>;

/**
 * Situações do filtro da lista, no lugar das pastas do app do ODSign: a página é sempre a lista de todos os envelopes,
 * e a situação só filtra. Excluídos guarda os envelopes que saíram do Orvya (na conta ODSign, eles continuam como estão).
 */
export const SITUATIONS: { value: Situation; label: string }[] = [
  { value: 'progress', label: 'Em curso' },
  { value: 'expiring', label: 'Expiram em breve' },
  { value: 'completed', label: 'Concluídos' },
  { value: 'drafts', label: 'Rascunhos' },
  { value: 'closed', label: 'Recusados, anulados ou expirados' },
  { value: 'deleted', label: 'Excluídos' },
];

export const RECIPIENT_TYPES: { value: RecipientType; label: string; hint: string }[] = [
  { value: 'signer', label: 'Assinatura obrigatória', hint: 'Recebe o link, lê o documento e assina.' },
  {
    value: 'in_person_signer',
    label: 'Assinatura presencial',
    hint: 'Funciona como a assinatura obrigatória: a pessoa assina pelo próprio link.',
  },
  {
    value: 'viewer',
    label: 'Apenas visualização',
    hint: 'Recebe o link, abre o documento e clica em Concluir. Não assina.',
  },
  {
    value: 'cc',
    label: 'Apenas cópia',
    hint: 'Não age no envelope. Recebe o documento concluído quando todos terminarem.',
  },
];

export const signs = (type: RecipientType) => type === 'signer' || type === 'in_person_signer';

export const CHANNELS: { value: Channel; label: string }[] = [
  { value: 'email', label: 'E-mail' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'sms', label: 'SMS' },
];

export const CHANNEL_ICON: Record<Channel, IconName> = {
  email: 'envelope',
  whatsapp: 'whatsapp',
  sms: 'sms',
};

export const AUTH_METHODS: { value: AuthMethod; label: string; hint: string }[] = [
  {
    value: 'link',
    label: 'Link pessoal',
    hint: 'A pessoa abre o link que recebeu, clica em Assinar e confirma.',
  },
  { value: 'signature', label: 'Assinatura na tela', hint: 'A pessoa desenha a assinatura na tela.' },
  {
    value: 'email',
    label: 'Código por e-mail',
    hint: 'A pessoa confirma com um código de 6 dígitos enviado por e-mail.',
  },
  {
    value: 'sms',
    label: 'Código por SMS',
    hint: 'A pessoa confirma com um código de 6 dígitos enviado por SMS.',
  },
  {
    value: 'whatsapp',
    label: 'Código pelo WhatsApp',
    hint: 'A pessoa confirma com um código de 6 dígitos enviado pelo WhatsApp.',
  },
  {
    value: 'document',
    label: 'Documento pessoal',
    hint: 'A pessoa fotografa a frente e o verso de um documento oficial com foto (RG, CIN, CNH ou outro).',
  },
  {
    value: 'selfie',
    label: 'Selfie com documento',
    hint: 'A pessoa tira uma selfie segurando um documento oficial com foto.',
  },
];

export const AUTH_METHOD_ICON: Record<AuthMethod, IconName> = {
  link: 'link',
  signature: 'signature',
  email: 'envelope-circle-check',
  sms: 'sms',
  whatsapp: 'whatsapp',
  document: 'id-card',
  selfie: 'camera',
};

/**
 * Várias formas de autenticação por pessoa, as mesmas regras do ODSign (`Recipient::normalizeAuth`): a lista fica na
 * ordem das etapas — desenhar, fotografar o documento, a selfie e, por último, o código, que conclui. O link pessoal
 * vale sozinho (marcá-lo desmarca as outras, e marcar outra o desmarca) e só há um código por pessoa.
 */
export const AUTH_ORDER: AuthMethod[] = [
  'signature',
  'document',
  'selfie',
  'email',
  'sms',
  'whatsapp',
  'link',
];

/**
 * Formas de um destinatário copiado: só as que o Orvya envia. Com outra forma do ODSign (a "Assinatura pelo WhatsApp") ou
 * nenhuma, vale o padrão, documento pessoal.
 */
export function copiedAuth(
  methods: AuthMethod[] | null | undefined,
  single: AuthMethod | null,
): AuthMethod[] {
  const known = AUTH_ORDER.filter((m) => (methods?.length ? methods.includes(m) : m === single));
  return known.length ? known : ['document'];
}

/** Formas com código de 6 dígitos na hora de assinar: só uma por pessoa. */
export const TOKEN_AUTH: AuthMethod[] = ['email', 'sms', 'whatsapp'];

/** Coluna "Autenticação avançada" da lista; as demais ficam em "Autenticação padrão". */
export const ADVANCED_AUTH: AuthMethod[] = ['document', 'selfie'];

/** Marca ou desmarca uma forma e devolve a lista já nas regras do ODSign. */
export function toggleAuth(list: AuthMethod[], method: AuthMethod, on: boolean): AuthMethod[] {
  let next = list.filter((m) => m !== method);
  if (on) {
    if (method === 'link') next = [];
    else next = next.filter((m) => m !== 'link');
    if (TOKEN_AUTH.includes(method)) next = next.filter((m) => !TOKEN_AUTH.includes(m));
    next.push(method);
  }
  return AUTH_ORDER.filter((m) => next.includes(m));
}

export const authMethod = (value: AuthMethod | null | undefined) =>
  AUTH_METHODS.find((m) => m.value === value);
export const channel = (value: Channel | null | undefined) => CHANNELS.find((c) => c.value === value);

/** Campos posicionáveis pela API, com o tamanho padrão do ODSign (pontos PDF). */
export const FIELD_TYPES: { value: FieldType; label: string; width: number; height: number }[] = [
  { value: 'signature', label: 'Assinatura', width: 120, height: 40 },
  { value: 'initials', label: 'Iniciais', width: 60, height: 36 },
  { value: 'date_signed', label: 'Data da assinatura', width: 110, height: 18 },
  { value: 'name', label: 'Nome', width: 150, height: 18 },
  { value: 'email', label: 'E-mail', width: 170, height: 18 },
  { value: 'company', label: 'Empresa', width: 150, height: 18 },
  { value: 'title', label: 'Cargo', width: 120, height: 18 },
  { value: 'text', label: 'Texto', width: 140, height: 20 },
  { value: 'number', label: 'Número', width: 90, height: 20 },
  { value: 'checkbox', label: 'Caixa de seleção', width: 14, height: 14 },
  { value: 'note', label: 'Nota', width: 160, height: 40 },
];

/** Downloads do envelope concluído; só os que o nome não explica levam uma linha de apoio. */
export const DOWNLOADS: { kind: DocumentKind; label: string; hint?: string; suffix: string }[] = [
  { kind: 'signed', label: 'Documento assinado', suffix: '-assinado.pdf' },
  { kind: 'original', label: 'Documento original', suffix: '-original.pdf' },
  { kind: 'certificate', label: 'Relatório', hint: 'Provas de integridade', suffix: '-certificado.pdf' },
  {
    kind: 'package',
    label: 'Trilha completa (.zip)',
    hint: 'Assinado, original, comprovante e carimbo do tempo',
    suffix: '-trilha-completa.zip',
  },
];

export const VOID_REASONS = [
  'Uma ou mais partes recusaram os termos',
  'É necessário atualizar e reenviar o documento',
];

/**
 * Cores dos destinatários (faixa à esquerda do cartão), na paleta do Orvya. No claro: Azul Profundo, verde, âmbar, Céu,
 * vermelho e Marinho. No escuro o primário vira Céu e o Marinho some no fundo: a primeira faixa fica no azul do botão
 * primário e a última no tom de série que clareia (`--chart-3`), para as seis continuarem distintas.
 */
export const RECIPIENT_COLORS = [
  'var(--button-primary)',
  'var(--success)',
  'var(--warning)',
  'var(--identity-sky)',
  'var(--destructive)',
  'var(--chart-3)',
];

export const SOURCE_LABEL: Record<string, string> = {
  web: 'App ou link de assinatura',
  api: 'API',
  sistema: 'Sistema',
};

/**
 * O celular só vai para o ODSign quando é usado (envio por WhatsApp ou SMS, token pelo celular ou código para abrir): com
 * o celular, o ODSign também manda o convite e os lembretes pelo WhatsApp da plataforma, o que conta na cota do plano.
 */
export function phoneNeeded(r: {
  type: RecipientType;
  channel: Channel;
  authMethods: AuthMethod[];
  whatsappAuth: boolean;
  smsAuth: boolean;
}) {
  return (
    r.channel !== 'email' ||
    (signs(r.type) &&
      (r.authMethods.includes('sms') ||
        r.authMethods.includes('whatsapp') ||
        r.whatsappAuth ||
        r.smsAuth))
  );
}

/** Celular com DDD (11 dígitos no Brasil) ou com `+` e o código do país, como a API do ODSign aceita. */
export function phoneValid(phone: string) {
  const digits = phone.replace(/\D+/g, '');
  if (phone.trim().startsWith('+')) return digits.length >= 8 && digits.length <= 15;
  return (
    digits.length === 10 ||
    digits.length === 11 ||
    (digits.length >= 12 && digits.length <= 13 && digits.startsWith('55'))
  );
}

/** Exibição do celular devolvido pelo ODSign (só dígitos com o código do país). */
export function formatPhone(phone: string | null) {
  if (!phone) return '';
  const d = phone.replace(/\D+/g, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    const local = d.slice(4);
    return `+55 ${d.slice(2, 4)} ${local.slice(0, local.length - 4)}-${local.slice(-4)}`;
  }
  return phone.startsWith('+') ? phone : `+${d}`;
}

/** Papel na assinatura (`sign_as` do ODSign), na ordem da tela Preparar de lá; as ações ficam sozinhas. */
export const SIGN_AS: { value: string; label: string; action?: boolean }[] = [
  { value: 'party', label: 'Parte' },
  { value: 'contractor', label: 'Contratante' },
  { value: 'contractee', label: 'Contratada' },
  { value: 'witness', label: 'Testemunha' },
  { value: 'surety', label: 'Fiador' },
  { value: 'guarantor', label: 'Avalista' },
  { value: 'joint_debtor', label: 'Devedor solidário' },
  { value: 'co_responsible', label: 'Responsável solidário' },
  { value: 'lessor', label: 'Locador' },
  { value: 'lessee', label: 'Locatário' },
  { value: 'seller', label: 'Vendedor' },
  { value: 'buyer', label: 'Comprador' },
  { value: 'transferor', label: 'Cedente' },
  { value: 'transferee', label: 'Cessionário' },
  { value: 'service_provider', label: 'Prestador(a) de serviços' },
  { value: 'employer', label: 'Empregador(a)' },
  { value: 'employee', label: 'Empregado(a)' },
  { value: 'legal_representative', label: 'Representante legal' },
  { value: 'attorney', label: 'Procurador' },
  { value: 'intervening', label: 'Interveniente' },
  { value: 'consenting_intervenor', label: 'Interveniente anuente' },
  { value: 'consenting', label: 'Anuente' },
  { value: 'issuer', label: 'Emitente' },
  { value: 'endorser', label: 'Endossante' },
  { value: 'other', label: 'Outro' },
  { value: 'approve', label: 'Aprovar', action: true },
  { value: 'ratify', label: 'Homologar', action: true },
  { value: 'receipt', label: 'Acusar recebimento', action: true },
];
export const MAX_SIGN_AS = 3;
export const SIGN_AS_ACTIONS = SIGN_AS.filter((r) => r.action).map((r) => r.value);

/**
 * Campo Papel da tela Preparar do ODSign: um só campo com "Assinar" (sem papel), as qualificações, as ações e, no fim,
 * quem não assina — que antes era o campo "Função no envelope" à parte.
 */
export const ROLE_CC = 'type:cc';
export const ROLE_VIEWER = 'type:viewer';

/** Documentos pedidos a quem assina: sugestões da tela Preparar do ODSign e o limite por pessoa. */
export const ATTACHMENT_SUGGESTIONS = [
  'RG ou CNH (frente e verso)',
  'CPF',
  'Comprovante de residência',
  'Comprovante de renda',
  'Certidão de casamento ou de nascimento',
  'Carteira de trabalho',
  'Contrato social ou estatuto',
  'Cartão do CNPJ',
  'Procuração',
];
export const MAX_ATTACHMENT_REQUESTS = 10;
