import type { ReactNode } from 'react';
import { Inbox } from '@orvya/ui/icons';

/** Estado vazio das listagens: ícone num círculo, título, explicação e a ação que resolve. */
export function AdminEmpty({ title, description, icon, children }: { title: string; description?: string; icon?: ReactNode; children?: ReactNode }) {
  return (
    <div role="status" className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div aria-hidden className="mb-4 flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground [&_:is(svg,[data-symbol])]:size-7">
        {icon ?? <Inbox />}
      </div>
      <h2 className="m-0 font-heading text-lg font-semibold">{title}</h2>
      {description && <p className="mt-1 mb-0 max-w-md text-sm text-muted-foreground">{description}</p>}
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}
