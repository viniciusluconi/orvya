import { SymbolIcon, type SemanticIconName } from '@orvya/ui/icons';

/** Ícone de seção do contato em fundo cinza. */
export function SectionIcon({ icon }: { icon: SemanticIconName }) {
  return (
    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
      <SymbolIcon name={icon} size="sm" />
    </span>
  );
}

/** Título de seção do contato com ícone em fundo cinza; usado no formulário e na visualização. */
export function SectionTitle({ icon, children }: { icon: SemanticIconName; children: string }) {
  return (
    <h2 className="m-0 flex items-center gap-2.5 text-base font-semibold text-foreground">
      <SectionIcon icon={icon} />
      {children}
    </h2>
  );
}
