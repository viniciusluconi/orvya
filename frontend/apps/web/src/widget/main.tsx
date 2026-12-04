import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/shadcn.css';
import { WidgetApp } from './WidgetApp';

// Entrada da página do widget (/widget, servida pelo nginx só com o token de uma caixa ligada).
const params = new URLSearchParams(window.location.search);
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <WidgetApp websiteToken={params.get('websiteToken') ?? ''} initialToken={params.get('token')} />
    </StrictMode>,
  );
}
