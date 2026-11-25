import * as React from 'react';
import { ChevronDownIcon, PlusIcon } from '@orvya/ui/icons';
import { cn } from 'cn';
import { IconButton } from '../components/Button';

type NativeSelectProps = Omit<React.ComponentProps<'select'>, 'size'> & {
  size?: 'sm';
  leadingIcon?: React.ReactNode;
  /**
   * Cadastro de uma opção nova pelo botão "+" ao lado do seletor (a lista nativa não aceita ações). `true` devolve o
   * foco ao seletor; um erro lançado aparece abaixo do campo.
   */
  onCreate?: (term: string) => boolean | void | Promise<boolean | void>;
  createLabel?: string;
};

/**
 * Seletor nativo: a lista aberta é a do navegador, com a fonte e o tema do app (`styles/global.css`), sem pesquisa
 * própria; as letras do teclado levam à opção, como em qualquer `<select>`. O próprio controle recebe register, reset,
 * foco de erro e o valor enviado no formulário.
 */
function NativeSelect({ className, size = 'sm', ref, children, leadingIcon, onCreate, createLabel = 'Cadastrar novo', ...props }: NativeSelectProps) {
  const control = React.useRef<HTMLSelectElement>(null);
  React.useImperativeHandle(ref, () => control.current!, []);
  const id = React.useId();
  const creationLock = React.useRef(false);
  const [creating, setCreating] = React.useState(false);
  const [createError, setCreateError] = React.useState('');

  const create = async () => {
    if (!onCreate || creationLock.current || props.disabled) return;
    creationLock.current = true;
    setCreateError('');
    try {
      const request = onCreate('');
      if (request instanceof Promise) setCreating(true);
      if ((await request) === true) control.current?.focus({ preventScroll: true });
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Não foi possível cadastrar. Tente novamente.');
    } finally {
      creationLock.current = false;
      setCreating(false);
    }
  };

  const field = (
    <>
      <select
        {...props}
        ref={control}
        disabled={props.disabled || creating}
        aria-busy={creating || props['aria-busy']}
        aria-describedby={[props['aria-describedby'], createError && `${id}-error`].filter(Boolean).join(' ') || undefined}
        data-field-frame=""
        data-slot="native-select"
        data-size={size}
        className={cn('h-(--control-h-md) w-full min-w-0 appearance-none rounded-control-md border border-input bg-background py-1 pr-8 pl-2.5 text-sm transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:cursor-not-allowed aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:bg-muted dark:hover:bg-filter-hover dark:aria-invalid:border-destructive dark:aria-invalid:ring-destructive/40', leadingIcon && 'pl-9')}
      >
        {children}
      </select>
      {leadingIcon && <span aria-hidden data-slot="select-leading-icon" className="pointer-events-none absolute top-1/2 left-2.5 flex -translate-y-1/2 text-muted-foreground [&_svg]:size-(--icon-sm)">{leadingIcon}</span>}
      <ChevronDownIcon className="pointer-events-none absolute top-1/2 right-2.5 size-(--icon-sm) -translate-y-1/2 text-muted-foreground" aria-hidden data-slot="native-select-icon" />
    </>
  );

  if (!onCreate) {
    return (
      <div className={cn('group/native-select relative w-fit has-[select:disabled]:opacity-50', className)} data-slot="native-select-wrapper" data-size={size}>
        {field}
      </div>
    );
  }
  return (
    <div className={cn('group/native-select flex w-fit flex-wrap items-center gap-x-2 gap-y-1', className)} data-slot="native-select-wrapper" data-size={size}>
      <div className="relative min-w-0 flex-1 has-[select:disabled]:opacity-50">{field}</div>
      <IconButton
        type="button"
        data-native-select-create=""
        label={creating ? 'Cadastrando…' : createLabel}
        disabled={props.disabled || creating}
        onClick={() => void create()}
      >
        <PlusIcon aria-hidden />
      </IconButton>
      {createError && <p role="alert" id={`${id}-error`} className="m-0 basis-full text-sm text-destructive">{createError}</p>}
    </div>
  );
}

function NativeSelectOption(props: React.ComponentProps<'option'>) {
  return <option data-slot="native-select-option" {...props} />;
}
function NativeSelectOptGroup(props: React.ComponentProps<'optgroup'>) {
  return <optgroup data-slot="native-select-optgroup" {...props} />;
}
export { NativeSelect, NativeSelectOptGroup, NativeSelectOption };
