import React from 'react';
import ReactDOM from 'react-dom/client';
import { Link, RouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import './styles/shadcn.css';
import './styles/global.css';
// Componentes no desenho do Chatwoot, depois do global.css para vencer as regras de mesma especificidade.
import './styles/chatwoot.css';
// Listagens no formato do HubSpot (cabeçalho, abas, barra, tabela e ações em lote), por último para valer sobre as demais.
import './styles/listing.css';
import { installTransientScrollbars } from './lib/transientScrollbars';
import { FeedbackProvider, LinkProvider, draftRegistry } from '@orvya/ui';
import { errorMessage, setApiHandlers } from './lib/api';
import { createAppQueryClient } from './lib/queryClient';
import { router } from './app/router';
import { clearSessionData, sessionExpired } from './lib/auth';
import { sessionContext } from './lib/sessionContext';
import { initializeAppTheme, syncAppThemeRoute } from './lib/theme';
import { installFocusIntent } from './lib/focusIntent';
import { DocumentViewerHost } from './components/document-viewer';

// Barra de rolagem dos painéis suspensos só enquanto rola.
installTransientScrollbars();

initializeAppTheme();
installFocusIntent();

const queryClient = createAppQueryClient();

/** Título fixo da aba, com o nome escrito como na marca: `Orvya` no aplicativo e `Orvya Console Admin` no Console Admin. */
function updateDocumentTitle() {
  const title = window.location.pathname.startsWith('/superadmin') ? 'Orvya Console Admin' : 'Orvya';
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
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider errorMessage={errorMessage}>
        {/* Links do design system (voltar, indicadores, abas) navegam pelo roteador, sem recarregar a página. */}
        <LinkProvider component={Link}>
          <RouterProvider router={router} useTransitions={false} />
          {/* Visualizador de PDF e Word em tela cheia, aberto por openDocumentViewer de qualquer tela. */}
          <DocumentViewerHost />
        </LinkProvider>
      </FeedbackProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
