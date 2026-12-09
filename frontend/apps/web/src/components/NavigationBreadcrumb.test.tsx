import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { NavigationBreadcrumb } from './NavigationBreadcrumb';

afterEach(cleanup);

/** A trilha lê o h1 da página depois de montar: espera o texto final. */
async function expectTrail(path: string, page: ReactNode, expected: string[]) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <NavigationBreadcrumb />
      <div data-page-content>{page}</div>
    </MemoryRouter>,
  );
  const nav = await screen.findByRole('navigation', { name: 'Navegação estrutural' });
  await waitFor(() =>
    expect(
      within(nav)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.trim()),
    ).toEqual(expected),
  );
}

it('na aba do contato, o último elo é o nome da aba, e não o nome do contato de novo', async () => {
  await expectTrail('/app/contacts/c1/charges', <h1>Maria Souza</h1>, [
    'Área de trabalho',
    'Contatos',
    'Maria Souza',
    'Cobranças',
  ]);
});

it('a aba Cadastro do contato aparece com o mesmo nome da tela', async () => {
  await expectTrail('/app/contacts/c1/data', <h1>Maria Souza</h1>, [
    'Área de trabalho',
    'Contatos',
    'Maria Souza',
    'Cadastro',
  ]);
});

it('o cabeçalho comum das Configurações não nomeia a página do workflow', async () => {
  await expectTrail(
    '/app/workflows/new',
    <>
      <div data-breadcrumb-skip className="contents">
        <h1>Configurações</h1>
      </div>
      <h1>Novo workflow</h1>
    </>,
    ['Área de trabalho', 'Configurações', 'Workflows', 'Novo workflow'],
  );
});

it.each([
  ['/app/contacts', 'Contatos'],
  ['/app/profile/calendar', 'Meu perfil'],
  ['/app/financial/bills', 'Financeiro'],
  ['/app/lawsuit-search/results', 'Monitor de buscas'],
])('%s, aberta pelo menu ou por uma aba, fica sem trilha', (path, title) => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <NavigationBreadcrumb />
      <div data-page-content>
        <h1>{title}</h1>
      </div>
    </MemoryRouter>,
  );
  expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  expect(screen.queryByRole('navigation', { name: 'Navegação estrutural' })).toBeNull();
});

it('mesclar contatos usa o mesmo nome da página', async () => {
  await expectTrail('/app/contacts/merge', <h1>Mesclar contatos</h1>, [
    'Área de trabalho',
    'Contatos',
    'Mesclar contatos',
  ]);
});

it('os detalhes do envelope ficam direto sob Assinaturas eletrônicas, sem o elo que só redireciona para a lista', async () => {
  await expectTrail('/app/odsign/envelopes/e1', <h1>Acordo extrajudicial</h1>, [
    'Área de trabalho',
    'Assinaturas eletrônicas',
    'Acordo extrajudicial',
  ]);
});
