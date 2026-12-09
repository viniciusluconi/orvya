import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, IconButton, useToast } from '@orvya/ui';
import type { NoticeInput, PlatformNotice } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { useMe } from '@/lib/auth';

/**
 * Altura da faixa: 36 px (uma linha) no computador e 52 px (até duas linhas) no celular, pela variável
 * `--notice-banner-h` de `styles/global.css`; o cabeçalho e o menu descem a mesma medida.
 */
export const NOTICE_BANNER_HEIGHT = 'var(--notice-banner-h)';

/**
 * Uma linha no computador, com rolagem lateral para textos longos; no celular, até duas linhas, com reticências e o
 * texto inteiro na dica.
 */
export function NoticeBanner({
  notice,
  onDismiss,
  dismissing = false,
  preview = false,
}: {
  notice: NoticeInput;
  onDismiss?: () => void;
  dismissing?: boolean;
  preview?: boolean;
}) {
  return (
    <div
      role="region"
      aria-label={preview ? 'Prévia do aviso' : 'Aviso da plataforma'}
      className="flex w-full min-w-0 items-center justify-center gap-2 px-3"
      style={{
        height: NOTICE_BANNER_HEIGHT,
        fontSize: notice.fontSize,
        color: notice.textColor,
        backgroundColor: notice.backgroundColor,
      }}
    >
      {notice.icon && <Icon name={notice.icon} size="md" className="shrink-0" aria-hidden />}
      <span
        className="min-w-0 overflow-x-auto whitespace-nowrap leading-6 max-md:line-clamp-2 max-md:whitespace-normal max-md:leading-[1.3]"
        tabIndex={0}
        title={notice.text}
      >
        {notice.text || (preview ? 'Seu aviso aparecerá aqui.' : '')}
      </span>
      {notice.hasButton &&
        (preview ? (
          <span className="max-w-[40%] shrink-0 truncate rounded border border-current px-2 leading-6">
            {notice.buttonText || 'Texto do botão'}
          </span>
        ) : (
          <a
            href={notice.buttonUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={notice.buttonText}
            className="max-w-[40%] shrink-0 truncate rounded border border-current px-2 leading-6 font-normal text-inherit hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
          >
            {notice.buttonText}
          </a>
        ))}
      {notice.dismissible && (
        <IconButton
          size="icon-xs"
          label="Fechar aviso"
          disabled={dismissing || preview}
          onClick={onDismiss}
          className="ml-1 text-inherit focus-visible:outline-2 focus-visible:outline-current"
        >
          <Icon name="times" aria-hidden />
        </IconButton>
      )}
    </div>
  );
}

export function useGlobalNotice() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const key = ['notices', me.user.id];
  const q = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.get<PlatformNotice[]>('/notices', undefined, { signal }),
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
  const [now, setNow] = useState(Date.now);
  const notice = q.data?.find((item) => item.enabled && Date.parse(item.expiresAt) > now);
  useEffect(() => {
    setNow(Date.now());
    if (!notice) return;
    const tick = () => setNow(Date.now());
    const timer = window.setTimeout(
      tick,
      Math.min(Math.max(0, Date.parse(notice.expiresAt) - Date.now()), 2_147_483_647),
    );
    window.addEventListener('focus', tick);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', tick);
    };
  }, [notice?.id, notice?.expiresAt, q.dataUpdatedAt]);
  const dismiss = useMutation({
    mutationFn: (id: string) => api.post(`/notices/${id}/dismiss`),
    onSuccess: (_data, id) => {
      qc.setQueryData<PlatformNotice[]>(key, (previous) => previous?.filter((item) => item.id !== id));
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return {
    height: notice ? NOTICE_BANNER_HEIGHT : '0px',
    banner: notice ? (
      <div className="fixed inset-x-0 top-0 z-40 lg:left-(--sidebar-width)">
        <NoticeBanner
          notice={notice}
          dismissing={dismiss.isPending}
          onDismiss={() => dismiss.mutate(notice.id)}
        />
      </div>
    ) : null,
  };
}
