import React from 'react';
import ReactDOM from 'react-dom/client';
import { Link, RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import './styles/shadcn.css';
import './styles/global.css';
import { FeedbackProvider, LinkProvider, draftRegistry } from '@orvya/ui';
import { errorMessage, setApiHandlers } from './lib/api';
import { createAppQueryClient } from './lib/queryClient';
import { router } from './app/router';
import { clearSessionData, sessionExpired } from './lib/auth';
import { sessionContext } from './lib/sessionContext';
import { initializeAppTheme, syncAppThemeRoute } from './lib/theme';
import { installFocusIntent } from './lib/focusIntent';
import { isSitePath } from './site/paths';

initializeAppTheme();
installFocusIntent();

const queryClient = createAppQueryClient();

/** Título fixo da aba, com o nome escrito como na marca: `Orvya` no aplicativo e `Orvya SuperAdmin` no painel. */
function updateDocumentTitle() {
  // Site público e central de ajuda: cada página define o próprio título (SEO).
  if (isSitePath(window.location.pathname)) return;
  const title = window.location.pathname.startsWith('/superadmin') ? 'Orvya SuperAdmin' : 'Orvya';
  if (document.title !== title) document.title = title;
}

updateDocumentTitle();
router.subscribe((state) => {
  updateDocumentTitle();
  syncAppThemeRoute(state.location.pathname);
});

setApiHandlers({
  unauthenticated: () => {
    if (['/login', '/install'].includes(window.location.pathname)) return;
    if (queryClient.getQueryData(['auth', 'me'])) sessionExpired.mark();
    if (draftRegistry.snapshot() && queryClient.getQueryData(['auth', 'me'])) {
      sessionContext.block('expired');
      void queryClient.cancelQueries();
      return;
    }
    sessionContext.accept(null);
    void clearSessionData(queryClient);
    queryClient.setQueryData(['auth', 'me'], null);
  },
  installRequired: () => {
    if (window.location.pathname !== '/install') window.location.assign('/install');
  },
  // SMS+ ligado depois que a sessão abriu: o /auth/me atualizado leva à confirmação do celular.
  phoneVerificationRequired: () => {
    void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider errorMessage={errorMessage}>
        {/* Links do design system (voltar, indicadores, abas) navegam pelo roteador, sem recarregar a página. */}
        <LinkProvider component={Link}>
          <RouterProvider router={router} />
        </LinkProvider>
      </FeedbackProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
