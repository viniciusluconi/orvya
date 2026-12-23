import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { FeedbackProvider } from '@orvya/ui';
import { PublicationTextCard } from './PublicationTextCard';

afterEach(cleanup);

const show = (text: string, origin: Record<string, string | null> = {}) =>
  render(
    <FeedbackProvider>
      <PublicationTextCard text={text} details={[['Diário', 'TJSP']]} publication={{ id: 'p1', ...origin }} />
    </FeedbackProvider>,
  );

it('publicação cancelada no DJEN avisa antes do texto, com a data e o motivo', () => {
  show('Intimação para réplica em 15 dias.', {
    canceledAt: '2026-12-11T15:00:00.000Z',
    cancelReason: 'Publicada em duplicidade.',
  });
  const notice = screen.getByRole('alert');
  expect(notice.textContent).toContain('Publicação cancelada no DJEN em 11/12/2026');
  expect(notice.textContent).toContain('Motivo: Publicada em duplicidade.');
  expect(notice.textContent).toContain('Confira os prazos criados a partir dela.');
  expect(notice.compareDocumentPosition(screen.getByText(/Intimação para réplica/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('mostra o órgão e o documento oficial, que é o caminho da publicação sem texto', () => {
  show('', { courtUnit: '2ª Vara Cível de Campinas', sourceUrl: 'https://pje.tjsp.jus.br/consulta/1' });
  expect(screen.getByText('2ª Vara Cível de Campinas')).toBeTruthy();
  expect(screen.getByText(/O diário não trouxe o texto/)).toBeTruthy();
  const link = screen.getByRole('link', { name: 'Abrir documento oficial' });
  expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual([
    'https://pje.tjsp.jus.br/consulta/1',
    '_blank',
    'noopener noreferrer',
  ]);
});

it('sem esses dados (importadas e antigas), nada muda', () => {
  show('');
  expect(screen.getByText('Conteúdo da publicação não informado.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByText('Órgão')).toBeNull();
});
