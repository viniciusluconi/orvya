import { Bar, BarChart, CartesianGrid, XAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@orvya/ui/shadcn/chart';
import {
  Tooltip,
  COLUMN_WIDTH,
  ICON_SIZES,
  ILLUSTRATIONS,
  ModalActions,
  type IconSize,
  type IllustrationName,
} from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { useState } from 'react';
import {
  Icon,
  AddLink,
  Autocomplete,
  Avatar,
  BackLink,
  Badge,
  Banner,
  BulkBar,
  Button,
  Card,
  Checkbox,
  Chip,
  CodeBlock,
  CodeInput,
  CopyButton,
  Counter,
  DateInput,
  DescriptionList,
  Disclosure,
  DragHandle,
  Dropdown,
  EmptyState,
  EntityIcon,
  ErrorState,
  FilterButton,
  FilterChips,
  FormModal,
  FormSection,
  PeriodNav,
  ProgressBar,
  SearchBox,
  SearchField,
  MultiSelectFilter,
  Field,
  FileDrop,
  FormRow,
  IconButton,
  Illustration,
  Kpi,
  KpiRow,
  MaskedInput,
  MiniCalendar,
  Modal,
  MoneyInput,
  PageHeader,
  RadioGroup,
  RepeatableRows,
  RichTextEditor,
  RowMenu,
  Segmented,
  Select,
  Skeleton,
  Spinner,
  StatusDot,
  Switch,
  Table,
  Tabs,
  Textarea,
  TextInput,
  useConfirm,
  useToast,
  Pagination,
  type AcOption,
  type FilterGroup,
  type IconName,
} from '@orvya/ui';
import { Building2 } from '@orvya/ui/icons';

const OPTIONS: AcOption[] = [
  'Mercado Bom Preço Ltda.',
  'Maria Aparecida Souza',
  'João Pereira Lima',
  'Construtora Horizonte S.A.',
].map((label, i) => ({ id: String(i), label, sublabel: i % 2 ? 'Cliente' : null }));
const ICONS: IconName[] = [
  'plus',
  'pen-to-square',
  'trash-alt',
  'search',
  'calendar-alt',
  'user',
  'file-alt',
  'folder',
  'sliders-h',
  'stars',
  'stopwatch',
  'check-circle',
];
const CONTACTS = [
  { id: '1', name: 'Maria Souza', phone: '(11) 98888-7777' },
  { id: '2', name: 'Construtora Horizonte', phone: '' },
];
const FILTER_GROUPS: FilterGroup[] = [
  {
    key: 'status',
    title: 'Situação',
    allLabel: 'Todas as situações',
    options: [
      { value: 'ACTIVE', label: 'Ativos', count: 12 },
      { value: 'TRIAL', label: 'Em avaliação', count: 3 },
    ],
  },
  {
    key: 'plan',
    title: 'Plano',
    multiple: true,
    options: [
      { value: 'SMART', label: 'Smart' },
      { value: 'PRO', label: 'Pro' },
    ],
  },
];

/** Styleguide (/dev/styleguide): todos os componentes de packages/ui e seus estados (doc 02 §7.2). */
export default function StyleguidePage() {
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState('a');
  const [modal, setModal] = useState(false);
  const [ac, setAc] = useState<AcOption | null>(null);
  const [date, setDate] = useState<string | null>('2026-10-27');
  const [money, setMoney] = useState<string | null>('1234.56');
  const [code, setCode] = useState('');
  const [cnj, setCnj] = useState('');
  const [rows, setRows] = useState([{ v: '' }]);
  const [html, setHtml] = useState('<p>Texto <strong>rico</strong></p>');
  const [files, setFiles] = useState<File[]>([]);
  const [sw, setSw] = useState(true);
  const [seg, setSeg] = useState('PF');
  const [radio, setRadio] = useState('A');
  const [method, setMethod] = useState('pix');
  const [subjects, setSubjects] = useState(['Contratos', 'Recursos']);
  const [subject, setSubject] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<string[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [important, setImportant] = useState(false);
  const [committed, setCommitted] = useState('');
  const [listFilters, setListFilters] = useState<Record<string, string>>({ status: 'ACTIVE' });
  const [form, setForm] = useState<'center' | 'drawer' | null>(null);
  return (
    <div
      style={{
        padding: 'var(--space-9)',
        maxWidth: 1200,
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-9)',
      }}
    >
      <PageHeader
        title="Styleguide Orvya"
        subtitle="Componentes do design system (packages/ui)"
        actions={
          <IconButton label="Atualizar">
            <Icon name="sync-alt" />
          </IconButton>
        }
      />

      <PageHeader
        back={<BackLink to="/dev/styleguide" label="Contas e usuários" />}
        summary
        title="Silva Advocacia"
        badges={
          <>
            <Badge tone="success">Ativo</Badge>
            <Badge tone="info">Smart · mensal</Badge>
          </>
        }
        subtitle="contato@silva.example · cliente desde 01/11/2026"
        alert="Exemplo de situação que pede atenção."
        actions={
          <>
            <Button variant="outline">Editar</Button>
            <RowMenu
              label="Mais ações"
              items={[{ label: 'Suspender' }, { separator: true }, { label: 'Excluir', danger: true }]}
            />
          </>
        }
      />

      <Card title="Busca e filtros reutilizáveis">
        <div className="stack-sm">
          <div className="page-toolbar">
            <FilterButton
              title="Filtros de exemplo"
              groups={FILTER_GROUPS}
              value={listFilters}
              onApply={setListFilters}
            />
            <SearchBox
              inputLabel="Busca aplicada ao parar de digitar"
              value={committed}
              onCommit={setCommitted}
              minLength={2}
            />
            <span className="text-sm text-muted-foreground">Termo aplicado: {committed || '—'}</span>
          </div>
          {/* A aparência do cabeçalho (só a borda), a única busca que expande lá; nas páginas fica o desenho do Filtrar, acima. */}
          <SearchBox
            appearance="outline"
            inputLabel="Busca no desenho do cabeçalho"
            value={search}
            onChange={setSearch}
          />
          <FilterChips
            groups={FILTER_GROUPS}
            value={listFilters}
            onRemove={(key) => setListFilters((current) => ({ ...current, [key]: '' }))}
          />
          {/* Barra das listagens: os filtros da página num só botão (FilterButton), antes da busca de largura fixa. */}
          <SearchField
            inputLabel="Pesquisar exemplos"
            value={search}
            onChange={(value) => setSearch(value)}
            filters={
              <FilterButton
                title="Filtros da listagem de exemplo"
                groups={FILTER_GROUPS}
                value={listFilters}
                onApply={setListFilters}
              />
            }
          />
          <PeriodNav
            label="Novembro de 2026"
            previousLabel="Mês anterior"
            nextLabel="Próximo mês"
            onPrevious={() => undefined}
            onNext={() => undefined}
          />
        </div>
      </Card>
      <Card title="Estados e gaveta">
        <div className="stack-sm">
          <ProgressBar label="Armazenamento usado" value={65} />
          <ErrorState
            description="Exemplo de falha recuperável."
            onRetry={() => toast.info('Nova tentativa solicitada.')}
          />
          <div className="row">
            <Button variant="outline" onClick={() => setDrawer(true)}>
              Abrir gaveta
            </Button>
            <Button variant="outline" onClick={() => setForm('center')}>
              Formulário em modal
            </Button>
            <Button variant="outline" onClick={() => setForm('drawer')}>
              Formulário em gaveta
            </Button>
          </div>
          <CodeBlock label="Exemplo de JSON">
            {JSON.stringify({ status: 'ACTIVE', plano: 'Smart' }, null, 2)}
          </CodeBlock>
          <CodeBlock variant="terminal" label="Exemplo de registro">
            {'[03:00] Conferência iniciada\n[03:02] 128 cobranças verificadas'}
          </CodeBlock>
        </div>
      </Card>
      <Modal open={drawer} placement="drawer" size="narrow" title="Detalhes" onClose={() => setDrawer(false)}>
        <Field label="Nome">
          <TextInput />
        </Field>
      </Modal>
      <FormModal
        open={!!form}
        placement={form ?? 'center'}
        size={form === 'drawer' ? 'medium' : undefined}
        title="Novo escritório"
        confirmLabel="Criar escritório"
        onClose={() => setForm(null)}
        onConfirm={() => {
          toast.success('Exemplo enviado.');
          setForm(null);
        }}
      >
        <Field label="Nome" required>
          <TextInput name="name" />
        </Field>
      </FormModal>
      <Card title="Botões">
        <div className="row">
          <Button icon={<Icon name="plus" />}>Adicionar primeira tarefa</Button>
          <Button variant="default" size="sm">
            Contratar
          </Button>
          <Button variant="outline">Adicionar tarefa</Button>
          <Button variant="outline" iconRight={<Icon name="angle-down" />}>
            Por semana
          </Button>
          <Button variant="link">Ver detalhes</Button>
          <Button variant="destructive">Excluir mesmo assim</Button>
          <Button variant="secondary">Secundário</Button>
          <Button loading>Salvando</Button>
          <Button disabled>Desabilitado</Button>
          <IconButton label="Mais ações">
            <Icon name="ellipsis-v" />
          </IconButton>
          {/* Alça das listas reordenáveis (planos, atividades de um workflow): recebe os atributos do dnd-kit. */}
          <DragHandle label="Reordenar exemplo" />
          <AddButton label="Adicionar tarefa" />
        </div>
        {/* Copiar: o mesmo botão no app, no Super Admin e no portal (só ícone ao lado do valor, ou com texto). */}
        <div className="row" style={{ marginTop: 'var(--space-5)' }}>
          <code className="text-xs">0000.11111 22222.333333</code>
          <CopyButton
            iconOnly
            text="0000.11111 22222.333333"
            label="Copiar linha digitável"
            message="Linha digitável copiada."
          />
          <CopyButton text="https://orvya.net/webhook" message="Endereço copiado." />
        </div>
      </Card>

      <Card title="Ícones — Lucide">
        <div className="row" role="list" aria-label="Exemplos de ícones">
          {ICONS.map((name) => (
            <Tooltip key={name} content={name}>
              <span role="listitem" tabIndex={0}>
                <Icon name={name} />
              </span>
            </Tooltip>
          ))}
        </div>
        {/* Escala única (tokens --icon-*): o degrau vem do papel do ícone, não da tela. */}
        <div role="group" aria-label="Escala de ícones" className="mt-5 flex flex-wrap items-end gap-6">
          {(Object.entries(ICON_SIZES) as [IconSize, number][]).map(([step, px]) => (
            <span key={step} className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
              <Icon name="calendar-alt" size={step} className="text-foreground" />
              {step} · caixa de {px} px
            </span>
          ))}
        </div>
        <div
          role="group"
          aria-label="Status e seleção"
          className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm"
        >
          <span className="inline-flex items-center gap-1.5">
            <Icon name="check-circle" size="md" className="text-success" />
            Em dia
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Icon name="exclamation-triangle" size="md" className="text-warning" />
            Atenção
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Icon name="exclamation-circle" size="md" className="text-destructive" />
            Atrasado
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Icon name="info-circle" size="md" className="text-primary-text" />
            Informação
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Icon name="folder" size="md" />
            <Icon name="folder" size="md" className="text-primary-text" />
            Item do menu inativo e ativo
          </span>
        </div>
        <div className="row" style={{ marginTop: 'var(--space-5)' }}>
          <IconButton
            label="Marcar como importante"
            aria-pressed={important}
            onClick={() => setImportant((value) => !value)}
          >
            <Icon name="star" className={important ? 'text-priority-gold' : 'text-muted-foreground'} />
          </IconButton>
          <span>Alternar destaque</span>
          <span className="inline-flex items-center gap-1">
            <Icon name="star-half-alt" className="text-priority-gold" />
            Avaliação parcial
          </span>
          <Icon name="info-circle" aria-label="Informação sobre os ícones" />
        </div>
      </Card>

      <Card title="Campos">
        <FormRow>
          <CodeInput value={code} onChange={setCode} hint="Digite o código de seis dígitos." />
          <Field label="Título" required htmlFor="sg1" counter={{ value: 12, max: 116 }}>
            <TextInput id="sg1" placeholder="Digite o título" />
          </Field>
          <Field label="Com erro" required htmlFor="sg2" error="Obrigatório">
            <TextInput id="sg2" invalid />
          </Field>
          <Field label="Seleção">
            <Select
              options={[
                { value: '0', label: 'Baixa' },
                { value: '1', label: 'Média' },
                { value: '2', label: 'Alta' },
              ]}
            />
          </Field>
          <Field label="Assunto" hint="Escolha na lista ou cadastre um assunto pelo botão +.">
            <Select
              leadingIcon={<Icon name="folder" />}
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="Selecione um assunto"
              placeholderOnly
              options={subjects.map((label) => ({ value: label, label }))}
              onCreate={() => {
                // Demonstração: a lista nativa não tem pesquisa, então o cadastro cria um assunto numerado e o seleciona.
                const name = `Assunto ${subjects.length + 1}`;
                setSubjects((current) => (current.includes(name) ? current : [...current, name]));
                setSubject(name);
                return true;
              }}
            />
          </Field>
          <Field label="Desabilitado">
            <TextInput disabled value="Somente leitura" readOnly />
          </Field>
          <Field label="Data">
            <DateInput value={date} onChange={setDate} />
          </Field>
          <Field label="Valor">
            <MoneyInput value={money} onChange={setMoney} />
          </Field>
          <Field label="Número CNJ">
            <MaskedInput mask="cnj" value={cnj} onChange={setCnj} placeholder="0000000-00.0000.0.00.0000" />
          </Field>
          <Field label="Cliente (autocomplete creatable)">
            <Autocomplete
              value={ac}
              onChange={setAc}
              creatable
              load={async (q) => OPTIONS.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()))}
              placeholder="Encontre um contato"
            />
          </Field>
          {/* Seleção múltipla dentro de um painel ou formulário (como nos filtros dos relatórios), nunca como filtro solto. */}
          <Field label="Categorias">
            <MultiSelectFilter
              immediate
              className="w-full justify-between"
              label={filters.length ? `Selecionadas (${filters.length})` : 'Todas'}
              title="Categorias"
              value={filters}
              options={[
                { value: 'a', label: 'Categoria A' },
                { value: 'b', label: 'Categoria B' },
              ]}
              onChange={setFilters}
            />
          </Field>
        </FormRow>
        <Disclosure title="Campos somente leitura" className="mt-5">
          <FormRow>
            <Field label="Data registrada">
              <DateInput readOnly value={date} onChange={() => undefined} />
            </Field>
            <Field label="Valor registrado">
              <MoneyInput readOnly value={money} onChange={() => undefined} />
            </Field>
          </FormRow>
        </Disclosure>
        {/* Seção opcional de formulário longo: accordion recuado, recolhido ao abrir. */}
        <FormSection
          collapsible
          title="Dados complementares"
          description="Opcional: preencha quando tiver as informações."
          className="mt-5"
        >
          <FormRow>
            <Field label="Profissão">
              <TextInput />
            </Field>
            <Field label="Nacionalidade">
              <TextInput />
            </Field>
          </FormRow>
        </FormSection>
        <div style={{ marginTop: 'var(--space-5)' }} className="stack-sm">
          <Field label="Descrição">
            <Textarea placeholder="Digite a descrição da tarefa" />
          </Field>
          <div className="row">
            <Checkbox label="Dia inteiro" defaultChecked />
            <Switch checked={sw} onChange={setSw} label="Ativo" />
            <Segmented
              ariaLabel="Tipo de pessoa"
              value={seg}
              onChange={setSeg}
              options={[
                { value: 'PF', label: 'Pessoa física' },
                { value: 'PJ', label: 'Pessoa jurídica' },
              ]}
            />
            <RadioGroup
              ariaLabel="Situação do recebimento"
              value={radio}
              onChange={setRadio}
              options={[
                { value: 'A', label: 'A receber' },
                { value: 'B', label: 'Recebida' },
              ]}
            />
          </div>
          <Field label="Forma de pagamento">
            <RadioGroup
              variant="cards"
              value={method}
              onChange={setMethod}
              options={[
                { value: 'pix', label: 'Pix', description: 'Confirmação em segundos' },
                { value: 'boleto', label: 'Boleto', description: 'Até 3 dias úteis' },
              ]}
            />
          </Field>
          <RepeatableRows
            items={rows}
            onChange={setRows}
            empty={() => ({ v: '' })}
            addLabel="Adicionar telefone"
            render={(it, up) => (
              <MaskedInput
                mask="phoneWithDdi"
                aria-label="Telefone com DDD ou +DDI"
                value={it.v}
                onChange={(v) => up({ v })}
                placeholder="(00) 00000-0000"
              />
            )}
          />
          <RichTextEditor value={html} onChange={setHtml} />
          <FileDrop files={files} onChange={setFiles} />
          {/* A mesma escolha de arquivos em texto (abas da atividade), com os mesmos limites; e travada durante um envio. */}
          <div className="flex flex-wrap items-center gap-6">
            <FileDrop
              variant="link"
              files={[]}
              hideList
              onChange={(next) => setFiles((current) => [...current, ...next])}
              buttonLabel="Adicionar anexo"
            />
            <FileDrop
              variant="link"
              files={[]}
              hideList
              onChange={() => undefined}
              buttonLabel="Adicionar anexo (travado)"
              disabled
            />
          </div>
          <MiniCalendar
            value={date}
            onSelect={setDate}
            shortcuts={[{ label: 'Hoje', iso: new Date().toISOString().slice(0, 10) }]}
          />
        </div>
      </Card>

      <Card title="Abas, chips e badges">
        <Tabs
          idPrefix="tabs-styleguidepage-1"
          value={tab}
          onChange={setTab}
          items={[
            { key: 'a', label: 'Resumo' },
            {
              key: 'b',
              label: 'Atividades',
              icon: <Icon name="file-alt" />,
              count: 1234,
              status: { tone: 'warning', label: '3 atividades atrasadas' },
            },
            { key: 'c', label: 'Histórico' },
          ]}
        />
        <TabPanel idPrefix="tabs-styleguidepage-1" value={tab}>
          <div className="row" style={{ marginTop: 'var(--space-5)' }}>
            <Chip filter onRemove={() => undefined}>
              Responsável: Eu
            </Chip>
            <Chip
              icon={<Icon name="user" aria-hidden />}
              onRemove={() => undefined}
              removeLabel="Desvincular o contato"
            >
              Contato do Orvya: Ana Lima
            </Chip>
            <Badge tone="success">Ativo</Badge>
            <Badge tone="neutral">Cliente principal</Badge>
            <Badge asChild tone="info">
              <button type="button" onClick={() => setDrawer(true)}>
                Ver detalhes
              </button>
            </Badge>
            <Counter value={3} />
            <Counter value={2} tone="success" />
            <Counter value={16} />
            <Counter value={128} tone="danger" />
            <Avatar me />
            <Avatar name="Ana Lima" />
            <AddLink onClick={() => undefined}>Adicionar cliente</AddLink>
          </div>
          <div className="row" style={{ marginTop: 'var(--space-5)' }}>
            <Badge tone="warning">Em avaliação</Badge>
            <Badge tone="danger">Suspenso</Badge>
            <Badge tone="info">Plano Smart</Badge>
            <span className="row">
              <StatusDot tone="success" />
              Funcionando
            </span>
            <span className="row">
              <StatusDot tone="warning" />
              Atenção
            </span>
            <span className="row">
              <StatusDot tone="danger" />
              Com falha
            </span>
            <span className="row">
              <StatusDot tone="off" />
              Desligado
            </span>
            <EntityIcon size="sm">
              <Building2 />
            </EntityIcon>
            <EntityIcon>
              <Building2 />
            </EntityIcon>
            <EntityIcon active={false}>
              <Building2 />
            </EntityIcon>
          </div>
        </TabPanel>
      </Card>

      <div className="grid-2">
        <Card title="Card KPI" icon={<Illustration name="money" size={28} />} meta="Atualizado às 18:38">
          <KpiRow>
            <Kpi label="Total lançado (bruto)" value="R$ 0,00" />
            <Kpi label="Atrasadas" value="2" tone="danger" />
            <Kpi label="Recebido" value="R$ 1.250,00" tone="success" />
          </KpiRow>
          <KpiRow label="Indicadores de exemplo" className="mt-4">
            <Kpi
              label="Receita mensal"
              tone="accent"
              value="R$ 12.400,00"
              hint="+8% no mês"
              to="/dev/styleguide"
            />
            <Kpi
              label="Em avaliação"
              tone="warning"
              value="3"
              hint="1 termina em 7 dias"
              icon={<Icon name="stopwatch" />}
            />
            <Kpi label="Carregando" value="" loading />
          </KpiRow>
        </Card>
        <Card title="Lista de definição">
          <DescriptionList
            items={[
              ['Valor da causa', 'R$ 15.800,00'],
              ['Distribuído em', '15/09/2026'],
              ['Juízo', '1ª Vara Cível / Foro Central'],
            ]}
          />
        </Card>
        <Card title="Resumo em linhas (flush)" flush>
          <DescriptionList
            inline
            divided
            items={[
              ['Versão em execução', '1.0.3'],
              ['Ambiente', 'produção'],
              ['Modo de manutenção', 'Desligado'],
            ]}
          />
        </Card>
      </div>

      <Card title="Gráficos">
        <ChartContainer
          config={{ total: { label: 'Atividades', color: 'var(--chart-1)' } }}
          className="h-48 w-full aspect-auto"
        >
          <BarChart
            accessibilityLayer
            data={[
              { month: 'Ago', total: 18 },
              { month: 'Set', total: 27 },
              { month: 'Out', total: 36 },
            ]}
          >
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" tickLine={false} axisLine={false} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar dataKey="total" fill="var(--chart-1)" radius={4} />
          </BarChart>
        </ChartContainer>
      </Card>

      <Card title="Tabela">
        <BulkBar
          count={sel.length}
          total={2}
          onSelectAll={() => setSel(['1', '2'])}
          onClear={() => setSel([])}
          actions={[{ label: 'Exemplo de ação em lote', onClick: () => toast.info('Ação de demonstração.') }]}
        />
        <Table
          caption="Contatos de exemplo"
          selectable
          selected={sel}
          onSelectedChange={setSel}
          rowKey={(r) => r.id}
          getRowLabel={(r) => r.name}
          sort={sort}
          onSort={setSort}
          rows={
            sort
              ? [...CONTACTS].sort(
                  (a, b) => a.name.localeCompare(b.name, 'pt-BR') * (sort.dir === 'asc' ? 1 : -1),
                )
              : CONTACTS
          }
          muted={(r) => !r.phone}
          rowMenuLabel={(r) => `Ações para ${r.name}`}
          rowMenu={() => [{ label: 'Editar' }, { separator: true }, { label: 'Excluir', danger: true }]}
          columns={[
            { key: 'name', header: 'Nome', render: (r) => r.name, sortable: true },
            {
              key: 'phone',
              header: 'Telefone',
              width: COLUMN_WIDTH.code,
              render: (r) => r.phone || <span className="muted">Nenhum telefone</span>,
            },
          ]}
        />
        <Pagination
          page={1}
          pageSize={30}
          total={134}
          onPage={() => undefined}
          onPageSize={() => undefined}
        />
        <Table
          rowKey={() => 'x'}
          rows={[]}
          loading
          columns={[{ key: 'a', header: 'Carregando', render: () => null }]}
        />
      </Card>

      <Card title="Feedback">
        <div className="row">
          <Button
            onClick={() =>
              toast.success('O contato foi excluído.', { label: 'Desfazer', onClick: () => undefined })
            }
          >
            Toast sucesso
          </Button>
          <Button variant="destructive" onClick={() => toast.error('Revise os campos indicados')}>
            Toast erro
          </Button>
          <Button
            variant="outline"
            onClick={() => toast.info('Os processos selecionados estão sendo encerrados.')}
          >
            Toast info
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              void toast.promise(new Promise((resolve) => setTimeout(resolve, 2000)), {
                loading: 'Atualizando 50 processos…',
                success: '50 processos atualizados com sucesso.',
              })
            }
          >
            Toast processando
          </Button>
          <Button variant="outline" onClick={() => toast.warning('Revise os dados antes de continuar.')}>
            Toast alerta
          </Button>
          <Button
            variant="outline"
            title="Dica com posicionamento automático, acessível pelo mouse e pelo teclado."
          >
            Tooltip
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              confirm({
                title: 'Deseja excluir este processo?',
                message: 'Esta ação não pode ser desfeita.',
                confirmLabel: 'Excluir mesmo assim',
                danger: true,
              })
            }
          >
            Confirmação
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              confirm({
                title: 'Excluir escritório?',
                typeToConfirm: 'Silva & Associados',
                danger: true,
                confirmLabel: 'Excluir',
              })
            }
          >
            Digite para confirmar
          </Button>
          <Button variant="outline" onClick={() => setModal(true)}>
            Modal de tarefa
          </Button>
          <Dropdown
            trigger={(p) => (
              <Button variant="outline" iconRight={<Icon name="angle-down" />} {...p}>
                Menu
              </Button>
            )}
            items={[
              { label: 'Editar' },
              { label: 'Duplicar', disabled: true },
              { separator: true },
              { label: 'Excluir', danger: true },
            ]}
          />
        </div>
        <div style={{ marginTop: 'var(--space-5)' }} className="stack-sm">
          <Banner action={<Button>Conhecer planos</Button>}>
            Módulo exclusivo dos planos pagos, mas você pode testar agora.
          </Banner>
          <Banner
            tone="gray"
            title="Este processo ainda não tem um honorário registrado"
            action={
              <>
                <Button>Adicionar honorário</Button>
                <Button variant="outline">Lembrar depois</Button>
              </>
            }
          >
            Registrar agora evita retrabalho.
          </Banner>
          <ProgressBar label="Carregamento da página" value={60} className="rounded-none bg-primary/15" />
          <Spinner compact label="Carregando opções…" />
          <Skeleton count={3} />
        </div>
      </Card>

      <Card title="Estado vazio">
        <EmptyState
          illustration="tasks"
          title="Comece adicionando suas atividades"
          description="Organize o seu dia a dia e o da sua equipe."
          action={<Button icon={<Icon name="plus" />}>Adicionar atividade</Button>}
          learnMore={<a href="#saiba">Saiba mais sobre a Área de trabalho</a>}
        />
        <EmptyState compact filtered title="Nenhuma atividade encontrada" />
        {/* Todas as ilustrações, com o nome usado em `illustration`. */}
        <div
          data-testid="illustration-gallery"
          className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6"
        >
          {(Object.keys(ILLUSTRATIONS) as IllustrationName[]).map((n) => (
            <figure key={n} className="m-0 flex flex-col items-center gap-1">
              <Illustration name={n} size={80} />
              <figcaption className="text-xs text-muted-foreground">{n}</figcaption>
            </figure>
          ))}
        </div>
      </Card>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Adicionar tarefa"
        accent="var(--chart-3)"
        footer={<ModalActions onCancel={() => setModal(false)} confirmLabel="Salvar" />}
      >
        <Field label="Descrição da tarefa" required>
          <Textarea placeholder="Digite a descrição da tarefa" />
        </Field>
      </Modal>
    </div>
  );
}
