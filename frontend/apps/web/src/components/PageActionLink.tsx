import type { ComponentProps } from 'react';
import { Link } from 'react-router-dom';
import { Icon, type IconName } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

/** Link de ação secundária com o mesmo estilo nos cabeçalhos das páginas. */
export function PageActionLink({
  icon,
  children,
  className,
  ...props
}: ComponentProps<typeof Link> & { icon: IconName }) {
  return (
    <Link
      {...props}
      className={cn(
        'group/page-action inline-flex items-center gap-1 text-sm font-normal text-neutral-700 no-underline dark:text-neutral-300',
        className,
      )}
    >
      <Icon name={icon} size="sm" aria-hidden />
      <span className="group-hover/page-action:text-foreground">{children}</span>
    </Link>
  );
}
