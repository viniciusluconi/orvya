import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Dropdown, Modal, Textarea, useToast } from '@orvya/ui';
import { CaptainMark } from '@/modules/captain/icons';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { api, errorMessage } from '@/lib/api';
import { STATUS_KEY, useCaptainFeature } from './api';

export type RewriteOperation =
  'fix' | 'improve' | 'formal' | 'simple' | 'shorter' | 'friendly' | 'translate_en' | 'translate_es';

const OPERATIONS: { key: RewriteOperation; label: string }[] = [
  { key: 'simple', label: 'Linguagem simples (para o cliente)' },
  { key: 'formal', label: 'Mais formal' },
  { key: 'shorter', label: 'Mais curto' },
  { key: 'friendly', label: 'Mais cordial' },
  { key: 'improve', label: 'Melhorar a escrita' },
  { key: 'fix', label: 'Corrigir ortografia e gramática' },
  { key: 'translate_en', label: 'Traduzir para o inglês' },
  { key: 'translate_es', label: 'Traduzir para o espanhol' },
];

/** Texto do editor rico, com um parágrafo por linha. */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(
    html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d)>/gi, '\n'),
    'text/html',
  );
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Volta para o editor rico: cada linha vira um parágrafo. */
export function textToHtml(text: string): string {
  return text
    .split(/\n/)
    .map((line) => line.trim())
    .filter((line, i, all) => line !== '' || (i > 0 && all[i - 1] !== ''))
    .map((line) => (line ? `<p>${escape(line)}</p>` : ''))
    .join('');
}

/**
 * Botão Captain dos textos (porte das tarefas do editor do Chatwoot): linguagem simples, mais formal, mais curto,
 * cordial, melhorar, corrigir e traduzir. A resposta aparece para conferir; só substitui o texto ao confirmar.
 * `format="html"` lê e devolve o HTML do editor rico (a formatação vira parágrafos).
 * `matterId` é o processo do texto (`null` enquanto a pessoa não o escolhe): em segredo de justiça, o Assistente fica
 * desligado; o servidor confere de novo.
 */
export function CaptainRewriteButton({
  value,
  onApply,
  matterId,
  format = 'text',
  disabled,
}: {
  value: string;
  onApply: (next: string) => void;
  matterId: string | null;
  format?: 'text' | 'html';
  disabled?: boolean;
}) {
  const feature = useCaptainFeature('editor');
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ op: RewriteOperation; text: string } | null>(null);
  const matter = useQuery({
    queryKey: ['matters', matterId, 'secrecy'],
    queryFn: ({ signal }) =>
      api.get<{ judicialSecrecy?: boolean }>(`/matters/${matterId}`, undefined, { signal }),
    enabled: feature.visible && !!matterId,
    retry: false,
  });
  if (!feature.visible) return null;
  if (matterId && matter.data?.judicialSecrecy)
    return (
      <span className="text-xs text-muted-foreground">Segredo de justiça: o Assistente fica desligado</span>
    );
  const plain = format === 'html' ? htmlToText(value) : value.trim();
  const run = async (op: RewriteOperation) => {
    if (!plain) return toast.error('Escreva o texto antes de usar o Assistente.');
    setBusy(true);
    try {
      const r = await api.post<{ text: string }>('/captain/tasks/rewrite', {
        operation: op,
        text: plain,
        matterId,
      });
      setPreview({ op, text: r.text });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: STATUS_KEY });
    }
  };
  const label = OPERATIONS.find((o) => o.key === preview?.op)?.label ?? 'Assistente';
  return (
    <>
      <Dropdown
        align="end"
        items={OPERATIONS.map((o) => ({
          label: o.label,
          onClick: () => void run(o.key),
          disabled: !feature.usable,
        }))}
        trigger={(props) => (
          <Button
            {...props}
            type="button"
            variant="ghost"
            size="sm"
            className="captain-link"
            loading={busy}
            disabled={disabled || busy || !matterId || matter.isPending}
            title={
              !matterId
                ? 'Escolha o processo para usar o Assistente.'
                : feature.usable
                  ? undefined
                  : (feature.reason ?? undefined)
            }
          >
            {busy ? (
              <Shimmer as="span" className="text-sm">
                Reescrevendo…
              </Shimmer>
            ) : (
              <>
                <CaptainMark size={14} /> <span className="captain-text">Assistente</span>
              </>
            )}
          </Button>
        )}
      />
      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title={
          <span className="flex items-center gap-2">
            <CaptainMark size={16} /> {label}
          </span>
        }
        footer={
          <>
            <Button variant="cancel" onClick={() => setPreview(null)}>
              Cancelar
            </Button>
            <Button
              onClick={() => {
                if (preview) onApply(format === 'html' ? textToHtml(preview.text) : preview.text);
                setPreview(null);
              }}
            >
              Usar este texto
            </Button>
          </>
        }
      >
        <Textarea
          aria-label="Texto sugerido pelo Assistente"
          rows={10}
          value={preview?.text ?? ''}
          onChange={(e) => setPreview((p) => (p ? { ...p, text: e.target.value } : p))}
        />
        <p className="mt-2 text-xs text-muted-foreground">
          Gerado pelo Assistente. Confira e ajuste antes de usar.
        </p>
      </Modal>
    </>
  );
}
