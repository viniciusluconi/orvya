import type { ReactNode } from 'react';
import { Copy } from '../icons';
import { copyText } from '../lib/clipboard';
import { UiButton } from './UiButton';

/** Cartão contornado, com o título opcional. */
export function UiCard({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="ods-panel">
      {title && (
        <header className="ods-card-header">
          <div className="min-w-0 flex-auto">
            <h2 className="ods-section-title break-words">{title}</h2>
          </div>
        </header>
      )}
      <div className="ods-card-body">{children}</div>
    </section>
  );
}

/** Estado vazio: o ícone de 48, o título, uma frase e a ação que resolve. */
export function UiEmptyState({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="ods-empty">
      <div className="ods-empty-icon" aria-hidden="true">
        {icon}
      </div>
      <h2 className="ods-empty-title">{title}</h2>
      <p className="ods-empty-text">{description}</p>
      {children && <div className="ods-empty-action">{children}</div>}
    </div>
  );
}

/** Valor para copiar; `what` é o nome dele na confirmação ("Comando" → "Comando copiado."). */
export function UiCopyField({ value, what }: { value: string; what: string }) {
  return (
    <div className="ods-copy">
      <code className="ods-copy-value">{value}</code>
      <UiButton
        size="sm"
        variant="ghost"
        aria-label={`Copiar ${what.toLowerCase()}`}
        onClick={() => void copyText(value, what)}
      >
        <Copy size={18} />
        Copiar
      </UiButton>
    </div>
  );
}
