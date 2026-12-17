import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ActionChip,
  ActionChipButton,
  Avatar,
  avatarInitials,
  Badge,
  Banner,
  Chip,
  Counter,
  CalendarInput,
  DateInput,
  Disclosure,
  MoneyInput,
  SearchBox,
  EmptyState,
  ErrorState,
  Field,
  FileDrop,
  FormSection,
  Icon,
  PeriodNav,
  PageLoading,
  Radio,
  RadioGroup,
  RepeatableRows,
  SecondarySidebar,
  Segmented,
  Spinner,
  Switch,
  TableSurface,
  TextInput,
} from '@orvya/ui';
import { INVOICE_STATUS_LABEL } from '@orvya/shared';
import { ApiError } from '@/lib/api';
import { ErrorCard } from './ErrorCard';
import { StatusBadge } from './StatusBadge';

/*
 * Estados e peças pequenas do design system usados em todas as telas (aplicativo, Super Admin e telas públicas): cada
 * teste fixa o contrato que as telas usam depois da consolidação (um só componente por função).
 */

afterEach(cleanup);

describe('campos somente leitura', () => {
  it('a busca não oferece limpeza nem consome Escape do painel', () => {
    const clear = vi.fn();
    const keyDown = vi.fn();
    render(
      <div onKeyDown={keyDown}>
        <SearchBox readOnly value="Silva" onClear={clear} inputLabel="Buscar contato" />
      </div>,
    );
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(clear).not.toHaveBeenCalled();
    expect(keyDown).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Limpar busca' })).toBeNull();
  });

  it('a colagem sobre o valor em reais selecionado não o altera', () => {
    const change = vi.fn();
    render(<MoneyInput readOnly aria-label="Preço" value="150.00" onChange={change} />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Preço' });
    input.select();
    fireEvent.paste(input, { clipboardData: { getData: () => 'R$ 20,00' } });
    expect(change).not.toHaveBeenCalled();
    expect(input.value).toBe('150,00');
  });

  it('data e mês não oferecem calendário editável; F4 não deixa abertura pendente', () => {
    const campos = (readOnly: boolean) => (
      <>
        <DateInput readOnly={readOnly} aria-label="Data" value="2026-11-26" onChange={vi.fn()} />
        <CalendarInput type="month" readOnly={readOnly} aria-label="Mês" value="2026-11" onChange={vi.fn()} />
      </>
    );
    const { rerender } = render(campos(true));
    expect(screen.queryByRole('button', { name: 'Abrir calendário' })).toBeNull();
    fireEvent.keyDown(screen.getByLabelText('Mês'), { key: 'F4' });
    rerender(campos(false));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Abrir calendário' })).toHaveLength(2);
  });
});

it('o calendário de mês só oferece meses no intervalo aceito pelo campo', () => {
  const change = vi.fn();
  render(
    <CalendarInput
      type="month"
      aria-label="Competência"
      value="2026-11"
      min="2026-11"
      max="2027-02"
      onChange={change}
    />,
  );
  const trigger = screen.getByRole('button', { name: 'Abrir calendário', expanded: false });
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
  fireEvent.keyDown(screen.getByLabelText('Competência'), { key: 'F4' });
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(trigger.getAttribute('aria-controls')).toBe(screen.getByRole('dialog', { name: 'Escolher mês' }).id);
  const button = (name: string) =>
    within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', { name });
  expect(button('Ano anterior').disabled).toBe(true);
  expect(button('outubro').disabled).toBe(true);
  expect(button('novembro').disabled).toBe(false);
  fireEvent.click(button('Próximo ano'));
  expect(button('Próximo ano').disabled).toBe(true);
  expect(button('março').disabled).toBe(true);
  fireEvent.click(button('fevereiro'));
  expect(change).toHaveBeenCalledWith('2027-02');
});

describe('estados de carregamento, vazio e erro', () => {
  it('o erro de carregamento é um só: título, motivo, referência para o suporte e "Tentar novamente"', () => {
    const retry = vi.fn();
    render(
      <ErrorCard
        title="Não foi possível carregar a conta."
        error={new ApiError(500, 'INTERNAL_ERROR', 'Falha na consulta', undefined, 'req-123')}
        onRetry={retry}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('data-slot')).toBe('error-state');
    expect(within(alert).getByText('Não foi possível carregar a conta.')).toBeTruthy();
    expect(within(alert).getByText('Falha na consulta')).toBeTruthy();
    expect(within(alert).getByText('Referência para o suporte: req-123')).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button', { name: 'Tentar novamente' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('sem nova tentativa (a lista tenta sozinha), o mesmo estado de erro, com o título padrão', () => {
    render(<ErrorState description="A lista tenta de novo sozinha em alguns segundos." />);
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Não foi possível carregar os dados.')).toBeTruthy();
    expect(within(alert).queryByRole('button')).toBeNull();
  });

  it('o carregamento anuncia o rótulo visível, com reticências tipográficas no padrão', () => {
    const { rerender } = render(<Spinner />);
    expect(screen.getByRole('status').textContent).toBe('Carregando…');
    rerender(<Spinner label="Carregando as conversas…" />);
    expect(screen.getByRole('status').textContent).toBe('Carregando as conversas…');
  });

  it('a barra superior indica carregamento indeterminado com um nome acessível', () => {
    render(<PageLoading label="Abrindo página" />);
    const bar = screen.getByRole('progressbar', { name: 'Abrindo página' });
    expect(bar.hasAttribute('aria-valuenow')).toBe(false);
    expect(bar.textContent).toBe('');
  });

  it('o vazio é um título (h2 nas áreas, h1 na página inteira), com texto, ação e "Saiba mais"', () => {
    const { rerender } = render(
      <EmptyState
        filtered
        title="Nenhum contato encontrado"
        action={<button type="button">Limpar filtros</button>}
        learnMore={<a href="#ajuda">Saiba mais</a>}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Nenhum contato encontrado' })).toBeTruthy();
    expect(screen.getByText('Verifique os filtros selecionados.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Limpar filtros' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Saiba mais' })).toBeTruthy();
    rerender(<EmptyState level={1} illustration="not-found" title="Página não encontrada" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Página não encontrada' })).toBeTruthy();
    expect(screen.queryByText('Verifique os filtros selecionados.')).toBeNull();
  });
});

describe('avisos da página', () => {
  it('cada tom tem o papel certo: erro é alerta, andamento é status ocupado e os demais são notas', () => {
    render(
      <>
        <Banner tone="danger" title="Falhou">
          Detalhe
        </Banner>
        <Banner tone="progress" title="Atualizando">
          Aguarde
        </Banner>
        <Banner tone="warning" title="Atenção" action={<button type="button">Resolver</button>}>
          Pendência
        </Banner>
      </>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Falhou');
    const progress = screen.getByRole('status');
    expect(progress.getAttribute('aria-busy')).toBe('true');
    expect(progress.getAttribute('aria-live')).toBe('polite');
    const note = screen.getByRole('note');
    expect(within(note).getByRole('button', { name: 'Resolver' })).toBeTruthy();
  });

  it('sem ícone quando a tela pede (`icon={false}`)', () => {
    const { container } = render(
      <Banner tone="info" icon={false}>
        Só o texto
      </Banner>,
    );
    expect(container.querySelector('[data-symbol]')).toBeNull();
  });
});

describe('selos, contadores, avatares e etiquetas', () => {
  it('o selo de situação do painel usa o Badge com o tom e o rótulo de cada dicionário', () => {
    render(
      <>
        <StatusBadge status="ACTIVE" />
        <StatusBadge kind="invoice" status="OVERDUE" />
        <StatusBadge kind="webhook" status="RECEIVED" />
        <StatusBadge kind="generic" status="DESCONHECIDO" />
        <StatusBadge status="SUSPENDED" label="Suspenso em 01/11" strike />
      </>,
    );
    const badge = (text: string) => screen.getByText(text).closest('[data-slot="badge"]')!;
    expect(badge('Ativo').getAttribute('data-tone')).toBe('success');
    expect(badge(INVOICE_STATUS_LABEL.OVERDUE).getAttribute('data-tone')).toBe('caution');
    expect(badge('Recebido').getAttribute('data-tone')).toBe('info');
    expect(badge('DESCONHECIDO').getAttribute('data-tone')).toBe('neutral');
    expect(badge('Suspenso em 01/11').className).toContain('line-through');
    expect(badge('Suspenso em 01/11').getAttribute('data-tone')).toBe('danger');
  });

  it('o contador limita a 99+ e mantém o número completo no nome e na dica', () => {
    render(
      <>
        <Counter value={7} />
        <Counter value={128} tone="danger" />
        <Counter value={123} tone="success" label="123 não lidas" />
      </>,
    );
    const counters = document.querySelectorAll('[data-slot="counter"]');
    expect(counters[0].textContent).toBe('7');
    expect(counters[1].textContent).toBe('99+');
    expect(counters[1].getAttribute('aria-label')).toBe('128');
    expect(counters[1].getAttribute('title')).toBe('128');
    // O contador não sólido não leva a cor do tom: é claro com contorno, para não se perder sobre o fundo do botão
    // ou do dia selecionado. O tom continua no `data-tone`, e a cor só aparece no `solid` (teste seguinte).
    expect(counters[1].className).toContain('bg-background');
    expect(counters[1].className).toContain('text-secondary-foreground');
    expect(counters[1].className).toContain('outline-border');
    expect(counters[1].getAttribute('data-tone')).toBe('danger');
    expect(screen.getByRole('img', { name: '123 não lidas' }).getAttribute('data-tone')).toBe('success');
  });

  it('o contador sólido, do menu lateral e do calendário, é cheio na cor do tom com o número em branco', () => {
    render(<Counter value={33} tone="danger" solid />);
    const counter = document.querySelector('[data-slot="counter"]')!;
    expect(counter.textContent).toBe('33');
    expect(counter.className).toContain('bg-(--identity-danger)');
    expect(counter.className).toContain('text-white');
    expect(counter.className).not.toContain('bg-transparent');
    expect(counter.className).not.toContain('text-destructive-soft-foreground');
  });

  it('o chip de ação é um botão com o rótulo visível e, com ações, um grupo nomeado com os botões de ícone', () => {
    const open = vi.fn();
    const vote = vi.fn();
    render(
      <>
        <ActionChip
          icon={<Icon name="calendar-check" aria-hidden />}
          groupLabel="Sugestão de audiência: Criar audiência"
          aria-label="Sugestão: Criar audiência"
          onClick={open}
          actions={
            <ActionChipButton label="Sugestão correta" aria-pressed={false} onClick={vote}>
              <Icon name="thumbs-up" aria-hidden />
            </ActionChipButton>
          }
        >
          Criar audiência
        </ActionChip>
      </>,
    );
    const group = screen.getByRole('group', { name: 'Sugestão de audiência: Criar audiência' });
    fireEvent.click(within(group).getByRole('button', { name: 'Sugestão: Criar audiência' }));
    expect(open).toHaveBeenCalledOnce();
    fireEvent.click(within(group).getByRole('button', { name: 'Sugestão correta' }));
    expect(vote).toHaveBeenCalledOnce();
  });

  it('o selo interativo é o próprio controle, com o nome visível, o tom e a ação nativa', () => {
    const pick = vi.fn();
    render(
      <>
        <Badge asChild wrap tone="info">
          <button type="button" onClick={pick}>
            Reagendar: hoje
          </button>
        </Badge>
        <Badge asChild>
          <a href="#contato">Ana Lima</a>
        </Badge>
      </>,
    );
    const button = screen.getByRole('button', { name: 'Reagendar: hoje' });
    expect(button.getAttribute('data-slot')).toBe('badge');
    expect(button.getAttribute('data-tone')).toBe('info');
    fireEvent.click(button);
    expect(pick).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: 'Ana Lima' }).getAttribute('href')).toBe('#contato');
  });

  it('o avatar tem as mesmas iniciais em todas as telas e, decorativo, sai da árvore acessível', () => {
    expect(avatarInitials('Maria da Silva')).toBe('MS');
    expect(avatarInitials('Ana')).toBe('A');
    expect(avatarInitials('  ')).toBe('?');
    expect(avatarInitials('Ana', true)).toBe('EU');
    render(
      <>
        <Avatar name="Maria da Silva" tooltip={false} />
        <Avatar name="João Pereira" decorative tooltip={false} />
      </>,
    );
    expect(screen.getByRole('img', { name: 'Maria da Silva' }).textContent).toBe('MS');
    expect(screen.queryByRole('img', { name: 'João Pereira' })).toBeNull();
  });

  it('a etiqueta removível nomeia o "x" pelo texto ou pela ação informada e aceita ícone', () => {
    const remove = vi.fn();
    const unlink = vi.fn();
    render(
      <>
        <Chip filter onRemove={remove}>
          Responsável: Eu
        </Chip>
        <Chip
          icon={<Icon name="user" aria-hidden />}
          onRemove={unlink}
          removeLabel="Desvincular o contato"
        >{`Contato do Orvya: ${'Ana Lima'}`}</Chip>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remover Responsável: Eu' }));
    expect(remove).toHaveBeenCalledOnce();
    const linked = screen.getByText('Contato do Orvya: Ana Lima').closest('[data-slot="badge"]')!;
    expect(linked.querySelector('[data-symbol="user"]')).toBeTruthy();
    fireEvent.click(within(linked as HTMLElement).getByRole('button', { name: 'Desvincular o contato' }));
    expect(unlink).toHaveBeenCalledOnce();
  });
});

describe('controles de navegação e de formulário', () => {
  it('a navegação de período troca pelas setas nomeadas e anuncia o período', () => {
    const previous = vi.fn();
    const next = vi.fn();
    render(
      <PeriodNav
        label="Novembro de 2026"
        previousLabel="Mês anterior"
        nextLabel="Próximo mês"
        onPrevious={previous}
        onNext={next}
      />,
    );
    expect(screen.getByText('Novembro de 2026').getAttribute('aria-live')).toBe('polite');
    fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }));
    fireEvent.click(screen.getByRole('button', { name: 'Próximo mês' }));
    expect(previous).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
  });

  it('a seção opcional dos formulários longos abre pelo título, preserva os campos recolhidos e abre com erro', () => {
    function View({ invalid }: { invalid?: boolean }) {
      return (
        <FormSection
          collapsible
          keepMounted
          title="Dados complementares"
          description="Opcional"
          invalid={invalid}
        >
          <Field label="Profissão">
            <TextInput defaultValue="Engenheira" />
          </Field>
        </FormSection>
      );
    }
    const { rerender } = render(<View />);
    const header = screen.getByRole('button', { name: 'Dados complementares' });
    expect(header.closest('h2')).toBeTruthy();
    expect(header.getAttribute('aria-expanded')).toBe('false');
    // Recolhida, o campo continua montado (rascunho e valor preservados), mas fora da leitura.
    expect(screen.queryByRole('textbox', { name: 'Profissão' })).toBeNull();
    expect((document.querySelector('input') as HTMLInputElement).value).toBe('Engenheira');
    fireEvent.click(header);
    expect(screen.getByRole('textbox', { name: 'Profissão' })).toBeTruthy();
    fireEvent.click(header);
    rerender(<View invalid />);
    expect(screen.getByRole('button', { name: 'Dados complementares' }).getAttribute('aria-expanded')).toBe(
      'true',
    );
  });

  it('o conteúdo complementar recolhível abre e fecha pelo próprio título', () => {
    render(
      <Disclosure title="Código para abrir o documento">
        <p>Conteúdo</p>
      </Disclosure>,
    );
    const toggle = screen.getByRole('button', { name: 'Código para abrir o documento' });
    expect(screen.queryByText('Conteúdo')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText('Conteúdo')).toBeTruthy();
  });

  it('o seletor segmentado marca a opção com aria-pressed e todas ficam no Tab', () => {
    function View() {
      const [value, setValue] = useState('PF');
      return (
        <Segmented
          ariaLabel="Tipo de pessoa"
          value={value}
          onChange={setValue}
          options={[
            { value: 'PF', label: 'Pessoa física' },
            { value: 'PJ', label: 'Pessoa jurídica' },
          ]}
        />
      );
    }
    render(<View />);
    const group = screen.getByRole('group', { name: 'Tipo de pessoa' });
    expect(within(group).getByRole('button', { name: 'Pessoa física' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(within(group).getByRole('button', { name: 'Pessoa jurídica' }));
    expect(within(group).getByRole('button', { name: 'Pessoa jurídica' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(within(group).getByRole('button', { name: 'Pessoa física' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  it('rádios em células distintas enviam um único valor para a linha', () => {
    function View() {
      const [value, setValue] = useState('a');
      return (
        <form aria-label="Comparação">
          <TableSurface caption="Comparação dos contatos">
            <tbody>
              <tr>
                {['a', 'b'].map((id) => (
                  <td key={id}>
                    <Radio
                      name="manter"
                      value={id}
                      checked={value === id}
                      onCheckedChange={() => setValue(id)}
                      label={`Contato ${id}`}
                    />
                  </td>
                ))}
              </tr>
            </tbody>
          </TableSurface>
        </form>
      );
    }
    render(<View />);
    fireEvent.click(screen.getByText('Contato b'));
    expect(screen.getByRole('radio', { name: 'Contato b', checked: true })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Contato a', checked: false })).toBeTruthy();
    expect(new FormData(screen.getByRole<HTMLFormElement>('form')).getAll('manter')).toEqual(['b']);
  });

  it('os rádios em cartões têm nome separado da descrição e as setas pulam opções indisponíveis', async () => {
    function View() {
      const [value, setValue] = useState('PIX');
      return (
        <Field label="Forma de pagamento">
          <RadioGroup
            variant="cards"
            value={value}
            onChange={setValue}
            options={[
              {
                value: 'PIX',
                label: 'Pix',
                icon: <Icon name="info-circle" />,
                description: 'Confirmação em segundos',
              },
              { value: 'CARD', label: 'Cartão', disabled: true },
              { value: 'BOLETO', label: 'Boleto' },
            ]}
          />
        </Field>
      );
    }
    render(<View />);
    const group = within(screen.getByRole('radiogroup', { name: 'Forma de pagamento' }));
    const pix = group.getByRole('radio', {
      name: 'Pix',
      description: 'Confirmação em segundos',
      checked: true,
    });
    expect(group.getByRole<HTMLButtonElement>('radio', { name: 'Cartão' }).disabled).toBe(true);
    pix.focus();
    fireEvent.keyDown(pix, { key: 'ArrowRight' });
    await waitFor(() =>
      expect(document.activeElement).toBe(group.getByRole('radio', { name: 'Boleto', checked: true })),
    );
    fireEvent.keyUp(document.activeElement!, { key: 'ArrowRight' });
    expect(pix.getAttribute('aria-checked')).toBe('false');
  });

  it('o interruptor é nomeado pelo rótulo visível e respeita o estado desabilitado', () => {
    const change = vi.fn();
    const { rerender } = render(<Switch checked={false} onChange={change} label="Ativo" />);
    fireEvent.click(screen.getByRole('switch', { name: 'Ativo' }));
    expect(change).toHaveBeenCalledWith(true);
    rerender(<Switch checked={false} onChange={change} label="Ativo" disabled />);
    expect((screen.getByRole('switch', { name: 'Ativo' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('as linhas repetíveis acrescentam e removem itens pela lixeira nomeada', () => {
    function View() {
      const [rows, setRows] = useState([{ v: '1' }]);
      return (
        <RepeatableRows
          items={rows}
          onChange={setRows}
          empty={() => ({ v: '' })}
          addLabel="Adicionar telefone"
          render={(item, update, i) => (
            <TextInput
              aria-label={`Telefone ${i + 1}`}
              value={item.v}
              onChange={(e) => update({ v: e.target.value })}
            />
          )}
        />
      );
    }
    render(<View />);
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar telefone' }));
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remover linha' })[0]);
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });
});

describe('envio de arquivos', () => {
  it('a zona de envio se chama pelo texto e pelo rótulo do botão visível, recusa o que passa do limite e remove pela ação da linha', () => {
    function View() {
      const [files, setFiles] = useState<File[]>([]);
      return (
        <FileDrop
          files={files}
          onChange={setFiles}
          multiple={false}
          accept=".pfx,.p12"
          maxSize={1024 * 1024}
          label="Arraste o certificado aqui ou clique para selecionar"
          buttonLabel="Selecionar certificado"
        />
      );
    }
    render(<View />);
    // O nome contém o texto do botão que a pessoa vê (comando de voz "Selecionar certificado").
    const zone = screen.getByRole('button', {
      name: /Arraste o certificado aqui ou clique para selecionar.*Selecionar certificado/,
    });
    fireEvent.drop(zone, {
      dataTransfer: { files: [new File(['x'.repeat(1024 * 1024 + 1)], 'grande.p12')] },
    });
    // O limite aparece como 1 MB, e não 1024 KB.
    expect(screen.getByRole('alert').textContent).toBe('grande.p12: excede o limite de 1 MB.');
    fireEvent.drop(zone, { dataTransfer: { files: [new File(['cert'], 'certificado.p12')] } });
    expect(screen.queryByRole('alert')).toBeNull();
    const remove = screen.getByRole('button', { name: 'Remover certificado.p12' });
    expect(remove.getAttribute('data-size')).toBe('icon-sm');
    fireEvent.click(remove);
    expect(screen.queryByRole('button', { name: 'Remover certificado.p12' })).toBeNull();
  });

  it('em texto (variant="link"), a escolha se chama pelo texto visível, aplica os mesmos limites e trava com disabled', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <FileDrop
        variant="link"
        files={[]}
        hideList
        onChange={onChange}
        maxFiles={2}
        maxSize={1024}
        buttonLabel="Adicionar anexo"
      />,
    );
    const zone = screen.getByRole('button', { name: 'Adicionar anexo' });
    expect(zone.getAttribute('aria-disabled')).toBeNull();
    const picker = vi
      .spyOn(zone.querySelector<HTMLInputElement>('input[type="file"]')!, 'click')
      .mockImplementation(() => undefined);
    fireEvent.keyDown(zone, { key: 'Enter' });
    expect(picker).toHaveBeenCalledTimes(1);
    // Soltar arquivos sobre o texto: os que cabem seguem, os demais aparecem na mesma lista de recusas da caixa.
    const ok = new File(['a'], 'a.pdf');
    fireEvent.drop(zone, { dataTransfer: { files: [ok, new File(['x'.repeat(2048)], 'grande.pdf')] } });
    expect(onChange).toHaveBeenLastCalledWith([ok]);
    expect(screen.getByRole('alert').textContent).toBe('grande.pdf: excede o limite de 1 KB.');
    // Travado: continua focável e anunciado, mas não abre o seletor nem aceita arquivos.
    onChange.mockClear();
    rerender(
      <FileDrop
        variant="link"
        files={[]}
        hideList
        onChange={onChange}
        maxFiles={2}
        maxSize={1024}
        buttonLabel="Adicionar anexo"
        disabled
      />,
    );
    expect(zone.getAttribute('aria-disabled')).toBe('true');
    expect(zone.getAttribute('tabindex')).toBe('0');
    fireEvent.click(zone);
    fireEvent.drop(zone, { dataTransfer: { files: [ok] } });
    expect(picker).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('estruturas de lista e navegação secundária', () => {
  it('a tabela de matriz é uma região rolável nomeada pela legenda', () => {
    render(
      <TableSurface caption="Fluxo de caixa de 2026">
        <tbody>
          <tr>
            <td>Honorários</td>
          </tr>
        </tbody>
      </TableSurface>,
    );
    const region = screen.getByRole('region', { name: 'Fluxo de caixa de 2026' });
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(within(region).getByRole('table', { name: 'Fluxo de caixa de 2026' })).toBeTruthy();
  });

  it('o menu secundário marca a seção atual, mostra o grupo e troca pelo clique', async () => {
    function View() {
      const [value, setValue] = useState<'office' | 'team' | 'security'>('office');
      return (
        <SecondarySidebar
          ariaLabel="Seções das configurações"
          value={value}
          onChange={setValue}
          items={[
            { key: 'office', label: 'Escritório', group: 'Geral', icon: <Icon name="building" /> },
            { key: 'team', label: 'Equipe', count: 4, group: 'Geral' },
            { key: 'security', label: 'Segurança', group: 'Acesso' },
          ]}
        >
          <p>Conteúdo de {value}</p>
        </SecondarySidebar>
      );
    }
    render(<View />);
    // Sem barra de abas acima, o título da seção aberta é o botão que abre o menu suspenso das seções (desde 17/12/2026;
    // antes, uma coluna de navegação à esquerda do conteúdo).
    const title = screen.getByRole('button', { name: 'Seções das configurações: Escritório' });
    expect(title.closest('h2')?.textContent).toBe('Escritório');
    fireEvent.keyDown(title, { key: 'Enter' });
    // O Radix nomeia o menu pelo botão que o abre (aria-labelledby), que leva o nome das seções e a seção aberta.
    const menu = within(await screen.findByRole('menu', { name: /^Seções das configurações/ }));
    const office = menu.getByRole('menuitem', { name: /^Escritório/ });
    const security = menu.getByRole('menuitem', { name: /^Segurança/ });
    expect(office.getAttribute('aria-current')).toBe('true');
    // O item traz o ícone que a seção informa e o visto de seção aberta, que nos outros fica invisível.
    expect(office.querySelector('[data-symbol="building"]')).not.toBeNull();
    expect(office.querySelector('[data-symbol="check"]')!.closest('.app-icon')!.classList.contains('invisible')).toBe(
      false,
    );
    expect(security.querySelector('[data-symbol="check"]')!.closest('.app-icon')!.classList.contains('invisible')).toBe(
      true,
    );
    // A seção atual não muda o peso do rótulo.
    expect(office.classList.contains('font-medium')).toBe(false);
    expect(security.getAttribute('aria-current')).toBeNull();
    expect(menu.getByText('Acesso')).toBeTruthy();
    // Ao contrário das abas, o menu secundário mantém o contador.
    expect(
      menu.getByRole('menuitem', { name: /^Equipe/ }).querySelector('[data-slot="tab-count"]')!.textContent,
    ).toBe('4');
    fireEvent.click(security);
    const reopened = screen.getByRole('button', { name: 'Seções das configurações: Segurança' });
    expect(reopened.closest('h2')?.textContent).toBe('Segurança');
    expect(screen.getByText('Conteúdo de security')).toBeTruthy();
    fireEvent.keyDown(reopened, { key: 'Enter' });
    const again = within(await screen.findByRole('menu', { name: /^Seções das configurações/ }));
    expect(again.getByRole('menuitem', { name: /^Segurança/ }).getAttribute('aria-current')).toBe('true');
    expect(again.getByRole('menuitem', { name: /^Escritório/ }).getAttribute('aria-current')).toBeNull();
  });
});
