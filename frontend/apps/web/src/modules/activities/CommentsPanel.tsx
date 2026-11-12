import { ErrorCard } from '@/components/ErrorCard';
import type { RefObject } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ACTIVITY_TYPE_LABEL, type ActivityType } from '@orvya/shared';
import { Avatar, EmptyState, Popover, Spinner } from '@orvya/ui';
import { api } from '@/lib/api';
import { relative } from '@/lib/format';
import { Button as ShadButton } from '@orvya/ui/shadcn/button';
import { CommentText } from './CommentText';

interface Recent {
  id: string;
  text: string;
  createdAt: string;
  authorName: string | null;
  mentioned: boolean;
  mentions?: string[];
  activity: { id: string; title: string; type: ActivityType };
}

/** Painel de comentários/menções recentes (ícone 💬 do header). */
export default function CommentsPanel({ anchor, onClose }: { anchor: RefObject<HTMLElement | null>; onClose: () => void }) {
  const navigate = useNavigate();
  const loc = useLocation();
  const q = useQuery({ queryKey: ['comments-recent'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<Recent[]>('/comments/recent', undefined, { signal }), refetchInterval: 60_000 });
  return (
    <Popover anchor={anchor} open onClose={onClose} align="end" role="dialog" label="Comentários recentes" className="overflow-hidden">
      <div className="flex max-h-[min(70vh,var(--radix-popover-content-available-height))] w-[380px] max-w-[calc(100vw-16px)] flex-col">
        <div className="flex shrink-0 items-center justify-between border-b border-input px-4 py-3">
          <h2 className="m-0 text-base font-semibold!">Comentários</h2>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {q.isError && <ErrorCard error={q.error} onRetry={() => q.refetch()} />}
          {q.isLoading && <Spinner />}
          {q.data?.length === 0 && <EmptyState compact illustration="comments" title="Nenhum comentário recente" description="Comentários e menções nas atividades em que você está envolvido aparecem aqui." />}
          {q.data?.map((c) => (
            <ShadButton
              key={c.id}
              variant="ghost"
              className="h-auto w-full items-start justify-start px-4 py-3 text-left whitespace-normal"
              onClick={() => {
                const p = new URLSearchParams(loc.search);
                p.set('activity', c.activity.id);
                navigate({ pathname: loc.pathname, search: `?${p}` });
                onClose();
              }}
            >
              <Avatar name={c.authorName} />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 flex-wrap items-baseline gap-2 text-sm [overflow-wrap:anywhere] text-muted-foreground [&>*]:min-w-0 [&>*]:max-w-full [&>b]:font-normal [&>b]:text-foreground">
                  <b>{c.authorName ?? 'Usuário'}</b>
                  <span>{relative(c.createdAt)}</span>
                  {c.mentioned && <span className="inline-flex text-xs font-normal text-primary-text uppercase">mencionou você</span>}
                </span>
                <span className="block overflow-hidden text-sm font-semibold text-ellipsis whitespace-nowrap text-foreground">
                  {ACTIVITY_TYPE_LABEL[c.activity.type]}: {c.activity.title}
                </span>
                <span className="mt-0.5 block text-sm font-normal break-words whitespace-pre-wrap"><CommentText text={c.text.length > 160 ? `${c.text.slice(0, 160)}…` : c.text} mentions={c.mentions} /></span>
              </span>
            </ShadButton>
          ))}
        </div>
      </div>
    </Popover>
  );
}
