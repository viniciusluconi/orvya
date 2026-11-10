import { maskEmail, SIGNATURE_ID_DOCUMENT_LABELS } from '@orvya/shared';
import type { ComposeEvent } from './compose';

type Evidence = { type: string; text: string; actor: string | null; ip: string | null; payload: unknown; occurredAt: Date };
type Signer = { id: string; name: string; email: string | null };

const SIDE = { FRONT: 'frente', BACK: 'verso' } as const;
/** Resultado da conferência automática da foto (`id-document.ts`), quando registrado. */
function doc(value: unknown) {
  const d = value as { kind?: string | null; face?: boolean; cpfMatched?: boolean } | undefined;
  if (!d?.kind) return '';
  return ` Conferência automática: ${SIGNATURE_ID_DOCUMENT_LABELS[d.kind] ?? 'documento'} reconhecido${d.face ? ', com a foto do titular' : ''}${d.cpfMatched ? ', CPF lido no documento' : ''}.`;
}

/**
 * Mensagens do Log do PDF no estilo do ODSign ("Operador com email … criou este documento", "<nome>
 * assinou. Pontos de autenticação: … IP: …"), montadas dos registros da trilha de evidências. O texto
 * gravado em cada registro continua sendo o que entra no hash; aqui só se compõe a leitura.
 */
export function evidenceLog(
  evidences: Evidence[],
  ctx: { publicCode: string; originalSha256?: string; signers: Signer[]; operators: Map<string, string>; authPoints: Map<string, string[]> },
): ComposeEvent[] {
  const signer = (p: Record<string, unknown>) => ctx.signers.find((s) => s.id === p.signerId);
  const who = (p: Record<string, unknown>) => signer(p)?.name ?? 'Signatário';
  const operator = (actor: string | null) => {
    const email = actor?.startsWith('office:') ? ctx.operators.get(actor.slice(7)) : undefined;
    return email ? `Operador com email ${maskEmail(email)}` : 'Operador';
  };
  const ip = (e: Evidence) => (e.ip ? ` IP: ${e.ip}.` : '');
  return evidences
    .map((e): ComposeEvent | null => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      let message: string;
      switch (e.type) {
        case 'CREATED': {
          // Em envelope com vários documentos, a via de cada um cita o próprio original.
          const original = ctx.originalSha256 ?? p.originalSha256;
          message = `${operator(e.actor)} criou este documento número ${ctx.publicCode}.${typeof original === 'string' ? ` Hash do original (SHA256) ${original}.` : ''}${ip(e)}`;
          break;
        }
        case 'UPDATED':
        case 'FIELDS_UPDATED':
          return null;
        case 'SENT': {
          const list = ctx.signers.map((s) => `${s.name}${s.email ? ` (${maskEmail(s.email)})` : ''}`).join(', ');
          const deadline = typeof p.expiresAt === 'string' ? new Date(p.expiresAt) : null;
          message = `${operator(e.actor)} enviou o documento para assinatura. Lista de Assinatura: ${list}.${deadline ? ` Data limite para assinatura: ${deadline.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.` : ''}${ip(e)}`;
          break;
        }
        case 'VIEWED':
          message = `${who(p)} visualizou o documento.${ip(e)}`;
          break;
        case 'LINK_REVEALED':
          message = `${operator(e.actor)} obteve o link de assinatura de ${who(p)}.${ip(e)}`;
          break;
        case 'CODE_SENT':
          message = `Token de verificação enviado para o e-mail de ${who(p)}${signer(p)?.email ? ` (${maskEmail(signer(p)!.email!)})` : ''}.${ip(e)}`;
          break;
        case 'CODE_VERIFIED':
          message = `${who(p)} confirmou o token enviado por e-mail.${ip(e)}`;
          break;
        case 'ID_PHOTO_UPLOADED':
          message =
            `${who(p)} enviou a foto do documento oficial (${SIDE[p.side as keyof typeof SIDE] ?? 'lado'}) com hash SHA256 ${String(p.sha256 ?? '')}.` +
            `${doc(p.document)}${ip(e)}`;
          break;
        case 'SIGNED': {
          const s = signer(p);
          const points = (s && ctx.authPoints.get(s.id)) ?? [];
          const loc = p.location as { status?: string; latitude?: number; longitude?: number } | undefined;
          message =
            `${who(p)} assinou.${points.length ? ` Pontos de autenticação: ${points.join(', ')}.` : ''}` +
            `${typeof p.signatureImageSha256 === 'string' ? ` Assinatura manuscrita com hash SHA256 ${p.signatureImageSha256}.` : ''}` +
            `${loc?.status === 'GRANTED' && loc.latitude != null && loc.longitude != null ? ` Geolocalização ${loc.latitude.toFixed(4)}, ${loc.longitude.toFixed(4)}.` : ''}` +
            `${ip(e)} Componente de assinatura Orvya web.`;
          break;
        }
        case 'REFUSED':
          message = `${who(p)} recusou a assinatura.${typeof p.reason === 'string' && p.reason ? ` Motivo: ${p.reason}.` : ''}${ip(e)}`;
          break;
        case 'GROUP_ACTIVATED':
          message = `Grupo ${String(p.group ?? '')} da ordem de assinatura liberado.`;
          break;
        case 'COMPLETED':
          message = `Processo de assinatura finalizado automaticamente. Motivo: todos os signatários assinaram. Processo de assinatura concluído para o documento número ${ctx.publicCode}.`;
          break;
        case 'CANCELED':
          message = `Processo de assinatura cancelado pelo operador.${typeof p.reason === 'string' && p.reason ? ` Motivo: ${p.reason}.` : ''}${ip(e)}`;
          break;
        case 'EXPIRED':
          message = 'Processo de assinatura encerrado: data limite atingida.';
          break;
        default:
          message = `${e.text}${ip(e)}`;
      }
      return { at: e.occurredAt, message };
    })
    .filter((e): e is ComposeEvent => e !== null);
}
