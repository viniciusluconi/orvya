import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Slot } from 'radix-ui';

// Texto centralizado na altura: com `line-height: normal`, a linha tem exatamente o ascendente e o descendente da fonte
// (sem espaço entre linhas, styles/fonts/amazon-ember.css) e as maiúsculas ficam no meio dos 18 px da etiqueta, com
// ícone (14 px, desde 26/11/2026, para o traço dos ícones) ou com o X de remover (10 px); texto em várias linhas cresce com 2 px acima e abaixo.
const badgeVariants = cva(
  'group/badge inline-flex w-fit shrink-0 items-center justify-center gap-[7px] rounded-control-sm bg-transparent px-[7px] py-0.5 min-h-[18px] text-[11px] leading-[normal] font-normal whitespace-nowrap uppercase outline-1 outline-solid -outline-offset-1 outline-[color:color-mix(in_srgb,currentColor_60%,transparent)] transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:outline-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&:is(a,button):hover]:bg-current/10 [&>:is(svg,[data-symbol])]:pointer-events-none [&>:is(svg,[data-symbol])]:size-3.5!',
  {
    variants: {
      variant: {
        default: 'text-primary-text',
        secondary: 'text-muted-foreground',
        destructive:
          'text-destructive-soft-foreground focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40',
        outline: 'text-foreground',
        ghost: 'text-muted-foreground [&:is(a,button):hover]:text-foreground',
        link: 'text-primary-text [&:is(a,button):hover]:text-primary-text-hover',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Badge({
  className,
  variant = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'span';

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
