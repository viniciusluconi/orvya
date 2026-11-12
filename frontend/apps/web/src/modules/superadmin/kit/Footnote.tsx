import type { ReactNode } from 'react';

/** Nota de rodapé das listagens do painel (regras e observações sobre os dados exibidos). */
export function Footnote({ children }: { children: ReactNode }) {
  return <p className="mt-3 mb-0 text-xs text-muted-foreground">{children}</p>;
}
