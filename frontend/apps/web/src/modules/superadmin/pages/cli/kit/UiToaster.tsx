import { createPortal } from 'react-dom';
import { CircleAlert, X } from '../icons';
import { observer } from '../lib/reactive';
import { dismiss, hold, release, toasts } from '../lib/toast';
import { scopeRoot } from './scope';

/**
 * Avisos rápidos no canto inferior esquerdo: o `toast()` de lib/toast. Uma região viva só; o aviso não some enquanto o mouse ou
 * o foco estão nele. O erro começa com "Erro:" para o leitor de tela.
 */
export const UiToaster = observer(function UiToaster() {
  return createPortal(
    <div
      className="ods-toaster pointer-events-none fixed right-4 left-4 z-[60] flex max-w-xl flex-col gap-2 sm:right-auto sm:min-w-80"
      aria-live="polite"
      aria-relevant="additions"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="ods-snackbar ods-rise-in"
          onMouseEnter={() => hold(t.id)}
          onMouseLeave={() => release(t.id)}
          onFocus={() => hold(t.id)}
          onBlur={() => release(t.id)}
        >
          {t.kind === 'error' && <CircleAlert size={20} className="ods-snackbar-icon" aria-hidden="true" />}
          <p className="ods-snackbar-text">
            {t.kind === 'error' && <span className="sr-only">Erro: </span>}
            {t.message}
          </p>
          <button
            type="button"
            className="ods-icon-button ods-hit"
            aria-label="Fechar o aviso"
            onClick={() => dismiss(t.id)}
          >
            <X size={20} />
          </button>
        </div>
      ))}
    </div>,
    scopeRoot(),
  );
});
