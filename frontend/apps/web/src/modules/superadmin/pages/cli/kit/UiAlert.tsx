import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from '../icons';

const ICONS = { info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleAlert, accent: Info };

/**
 * Aviso na página: o contêiner da cor, sem borda, o ícone de 20, o texto e a ação à direita (ou embaixo, sem espaço). Erro e
 * aviso são anunciados na hora pelo leitor de tela; informação e sucesso, com calma.
 */
export function UiAlert({
  tone = 'info',
  title,
  action,
  children,
}: {
  tone?: keyof typeof ICONS;
  title?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const Icon = ICONS[tone];
  return (
    <div
      className={`ods-alert ods-alert--${tone}`}
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
    >
      <div className="ods-alert-main">
        <Icon size={20} aria-hidden="true" />
        <div className="ods-alert-body">
          {title && <p className="ods-alert-title">{title}</p>}
          {children && <div className={title ? 'ods-alert-text' : undefined}>{children}</div>}
        </div>
      </div>
      {action && <div className="ods-alert-action">{action}</div>}
    </div>
  );
}
