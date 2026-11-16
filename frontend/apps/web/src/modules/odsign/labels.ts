import type { BadgeTone, IconName } from '@orvya/ui';
import type { AuthMethod, Channel, DocumentKind, EnvelopeStatus, FieldType, Folder, RecipientType } from './api';

/** Rótulos e textos de apoio iguais aos do app do ODSign (central de ajuda: docs.odsign.com.br). */

export const STATUS_LABEL: Record<EnvelopeStatus, string> = {
  created: 'Rascunho', sent: 'Em curso', delivered: 'Em curso', correct: 'A corrigir',
  completed: 'Concluído', declined: 'Recusado', voided: 'Anulado', expired: 'Expirado',
};

/** Ícone (preenchido) do selo de estado nos envelopes fora de curso; em curso, a coluna mostra a barra de progresso. */
export const STATUS_ICON: Partial<Record<EnvelopeStatus, IconName>> = {
  completed: 'check_circle', declined: 'cancel', voided: 'block', expired: 'schedule', created: 'edit_document', correct: 'edit',
};

/** Tom do selo de estado, o mesmo na coluna Estado da lista e no topo dos detalhes do envelope. */
export const STATUS_TONE: Record<EnvelopeStatus, BadgeTone> = {
  created: 'neutral', sent: 'info', delivered: 'info', correct: 'warning', completed: 'success', declined: 'danger', voided: 'neutral', expired: 'warning',
};

export const FOLDERS: { key: Folder; label: string }[] = [
  { key: 'all', label: 'Todos os envelopes' },
  { key: 'action', label: 'Ação necessária' },
  { key: 'drafts', label: 'Rascunhos' },
  { key: 'progress', label: 'Em curso' },
  { key: 'completed', label: 'Concluídos' },
  { key: 'expiring', label: 'Expiram em breve' },
  { key: 'closed', label: 'Recusados e anulados' },
  // Como a Eliminados do app do ODSign, só que no Orvya: o envelope excluído aqui continua como está na conta ODSign.
  { key: 'deleted', label: 'Excluídos' },
];

export const STATUS_FILTER_OPTIONS: { value: EnvelopeStatus; label: string }[] = [
  { value: 'sent', label: 'Em curso' },
  { value: 'completed', label: 'Concluído' },
  { value: 'declined', label: 'Recusado' },
  { value: 'voided', label: 'Anulado' },
  { value: 'expired', label: 'Expirado' },
  { value: 'created', label: 'Rascunho' },
  { value: 'correct', label: 'A corrigir' },
];

export const PERIOD_OPTIONS = [
  { value: '1d', label: 'Últimas 24 horas' },
  { value: '7d', label: 'Últimos 7 dias' },
  { value: '30d', label: 'Últimos 30 dias' },
  { value: '6m', label: 'Últimos 6 meses' },
  { value: '12m', label: 'Últimos 12 meses' },
  { value: 'all', label: 'Qualquer data' },
];

export const RECIPIENT_TYPES: { value: RecipientType; label: string; hint: string }[] = [
  { value: 'signer', label: 'Assinatura obrigatória', hint: 'Recebe o link, lê o documento e assina.' },
  { value: 'in_person_signer', label: 'Assinatura presencial', hint: 'Hoje funciona como a assinatura obrigatória: a pessoa recebe o próprio link e assina por ele.' },
  { value: 'viewer', label: 'Apenas visualização', hint: 'Recebe o link, abre o documento e clica em Concluir. Não assina.' },
  { value: 'cc', label: 'Apenas cópia', hint: 'Não age no envelope. Recebe o documento concluído quando todos terminarem.' },
];

export const signs = (type: RecipientType) => type === 'signer' || type === 'in_person_signer';

export const CHANNELS: { value: Channel; label: string }[] = [
  { value: 'email', label: 'E-mail' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'sms', label: 'SMS' },
];

export const CHANNEL_ICON: Record<Channel, IconName> = { email: 'mail', whatsapp: 'chat', sms: 'sms' };

export const AUTH_METHODS: { value: AuthMethod; label: string; hint: string }[] = [
  { value: 'link', label: 'Link pessoal', hint: 'A pessoa abre o link pessoal que recebeu, clica em Assinar e confirma. Nada mais é pedido.' },
  { value: 'signature', label: 'Assinatura manuscrita', hint: 'A pessoa desenha a assinatura na tela, com o dedo, o mouse ou uma caneta.' },
  { value: 'email', label: 'Token por e-mail', hint: 'Ao clicar em Assinar, a pessoa recebe um código de 6 dígitos no e-mail e o digita para confirmar.' },
  { value: 'sms', label: 'Token por SMS', hint: 'Ao clicar em Assinar, a pessoa recebe um código de 6 dígitos por SMS e o digita para confirmar.' },
  { value: 'whatsapp', label: 'Token pelo WhatsApp', hint: 'Ao clicar em Assinar, a pessoa recebe um código de 6 dígitos pelo WhatsApp e o digita para confirmar.' },
  { value: 'document', label: 'Documento pessoal', hint: 'A pessoa fotografa a frente e o verso de um documento oficial com foto (RG, CIN, CNH ou outro) pela câmera do navegador.' },
  { value: 'selfie', label: 'Selfie com documento', hint: 'A pessoa tira uma selfie segurando um documento oficial com foto ao lado do rosto, pela câmera da frente do navegador.' },
];

export const AUTH_METHOD_ICON: Record<AuthMethod, IconName> = {
  link: 'link', signature: 'signature', email: 'mark_email_read', sms: 'sms', whatsapp: 'chat', document: 'badge', selfie: 'photo_camera',
};

export const AUTH_METHOD_INFO =
  'Link pessoal, assinatura manuscrita e token por e-mail estão sempre disponíveis. Tokens por SMS e WhatsApp, documento pessoal e selfie dependem do plano e das cotas da conta ODSign; se a forma estiver indisponível, o ODSign recusa o envio e o envelope fica como rascunho.';

export const authMethod = (value: AuthMethod | null | undefined) => AUTH_METHODS.find((m) => m.value === value);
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

/** Downloads do envelope concluído, como a área Documentos do app do ODSign. */
export const DOWNLOADS: { kind: DocumentKind; label: string; hint: string; suffix: string }[] = [
  { kind: 'signed', label: 'Documento assinado', hint: 'Com a trilha de assinaturas no final', suffix: '-assinado.pdf' },
  { kind: 'original', label: 'Documento original', hint: 'Como foi enviado, antes das assinaturas', suffix: '-original.pdf' },
  { kind: 'certificate', label: 'Relatório', hint: 'Comprovante com as provas de integridade', suffix: '-certificado.pdf' },
  { kind: 'package', label: 'Trilha completa (.zip)', hint: 'Assinado, original, comprovante selado, carimbo do tempo (.tsr) e instruções', suffix: '-trilha-completa.zip' },
];

export const VOID_REASONS = ['Uma ou mais partes recusaram os termos', 'É necessário atualizar e reenviar o documento'];

/** Cores dos destinatários (faixa à esquerda do cartão), na paleta do Orvya. */
export const RECIPIENT_COLORS = ['var(--primary)', 'var(--success)', 'var(--warning)', 'var(--identity-sky)', 'var(--destructive)', 'var(--identity-navy)'];

export const SOURCE_LABEL: Record<string, string> = { web: 'App ou link de assinatura', api: 'API', sistema: 'Sistema' };

/**
 * O celular só vai para o ODSign quando é usado (envio por WhatsApp ou SMS, token pelo celular ou código para abrir): com
 * o celular, o ODSign também manda o convite e os lembretes pelo WhatsApp da plataforma, o que conta na cota do plano.
 */
export function phoneNeeded(r: { type: RecipientType; channel: Channel; authMethod: AuthMethod | ''; whatsappAuth: boolean; smsAuth: boolean }) {
  return r.channel !== 'email' || (signs(r.type) && (r.authMethod === 'sms' || r.authMethod === 'whatsapp' || r.whatsappAuth || r.smsAuth));
}

/** Celular com DDD (11 dígitos no Brasil) ou com `+` e o código do país, como a API do ODSign aceita. */
export function phoneValid(phone: string) {
  const digits = phone.replace(/\D+/g, '');
  if (phone.trim().startsWith('+')) return digits.length >= 8 && digits.length <= 15;
  return digits.length === 10 || digits.length === 11 || (digits.length >= 12 && digits.length <= 13 && digits.startsWith('55'));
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
  { value: 'party', label: 'Parte' }, { value: 'contractor', label: 'Contratante' }, { value: 'contractee', label: 'Contratada' },
  { value: 'witness', label: 'Testemunha' }, { value: 'surety', label: 'Fiador' }, { value: 'guarantor', label: 'Avalista' },
  { value: 'joint_debtor', label: 'Devedor solidário' }, { value: 'co_responsible', label: 'Responsável solidário' },
  { value: 'lessor', label: 'Locador' }, { value: 'lessee', label: 'Locatário' }, { value: 'seller', label: 'Vendedor' }, { value: 'buyer', label: 'Comprador' },
  { value: 'transferor', label: 'Cedente' }, { value: 'transferee', label: 'Cessionário' }, { value: 'service_provider', label: 'Prestador(a) de serviços' },
  { value: 'employer', label: 'Empregador(a)' }, { value: 'employee', label: 'Empregado(a)' }, { value: 'legal_representative', label: 'Representante legal' },
  { value: 'attorney', label: 'Procurador' }, { value: 'intervening', label: 'Interveniente' }, { value: 'consenting_intervenor', label: 'Interveniente anuente' },
  { value: 'consenting', label: 'Anuente' }, { value: 'issuer', label: 'Emitente' }, { value: 'endorser', label: 'Endossante' }, { value: 'other', label: 'Outro' },
  { value: 'approve', label: 'Aprovar', action: true }, { value: 'ratify', label: 'Homologar', action: true }, { value: 'receipt', label: 'Acusar recebimento', action: true },
];
export const MAX_SIGN_AS = 3;
export const SIGN_AS_ACTIONS = SIGN_AS.filter((r) => r.action).map((r) => r.value);

/** Documentos pedidos a quem assina: sugestões da tela Preparar do ODSign e o limite por pessoa. */
export const ATTACHMENT_SUGGESTIONS = [
  'RG ou CNH (frente e verso)', 'CPF', 'Comprovante de residência', 'Comprovante de renda', 'Certidão de casamento ou de nascimento',
  'Carteira de trabalho', 'Contrato social ou estatuto', 'Cartão do CNPJ', 'Procuração',
];
export const MAX_ATTACHMENT_REQUESTS = 10;
