import { Bar, BarChart, CartesianGrid, XAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@orvya/ui/shadcn/chart';
import { Tooltip, COLUMN_WIDTH, ILLUSTRATIONS, type IllustrationName } from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { AddButton } from '@/components/AddButton';
import { useState } from 'react';
import { Icon, AddLink, Autocomplete, Avatar, Badge, Banner, BulkBar, Button, Card, Checkbox, ChecklistWidget, Chip, Counter, DateInput, DescriptionList, Dropdown, EmptyState, ErrorState, ProgressBar, SearchField, MultiSelectFilter, Field, FileDrop, FormRow, IconButton, Illustration, Kpi, KpiRow, MaskedInput, MiniCalendar, Modal, MoneyInput, PageHeader, RadioGroup, RepeatableRows, RichTextEditor, Segmented, Select, Skeleton, Spinner, Switch, Table, Tabs, Textarea, TextInput, useConfirm, useToast, Pagination, type AcOption, type IconName } from '@orvya/ui';

const OPTIONS: AcOption[] = ['Mercado Bom Preço Ltda.', 'Maria Aparecida Souza', 'João Pereira Lima', 'Construtora Horizonte S.A.'].map((label, i) => ({ id: String(i), label, sublabel: i % 2 ? 'Cliente' : null }));
const ICONS: IconName[] = ['add', 'edit', 'delete', 'search', 'calendar_month', 'person', 'description', 'folder', 'tune', 'stars_2', 'timer', 'check_circle'];

/** Styleguide (/dev/styleguide): todos os componentes de packages/ui e seus estados (doc 02 §7.2). */
export default function StyleguidePage() {
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState('a');
  const [modal, setModal] = useState(false);
  const [ac, setAc] = useState<AcOption | null>(null);
  const [date, setDate] = useState<string | null>('2026-10-27');
  const [money, setMoney] = useState<string | null>('1234.56');
  const [cnj, setCnj] = useState('');
  const [rows, setRows] = useState([{ v: '' }]);
  const [html, setHtml] = useState('<p>Texto <strong>rico</strong></p>');
  const [files, setFiles] = useState<File[]>([]);
  const [sw, setSw] = useState(true);
  const [seg, setSeg] = useState('PF');
  const [radio, setRadio] = useState('A');
  const [sel, setSel] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<string[]>([]);
  const [drawer, setDrawer] = useState(false);
  const [important, setImportant] = useState(false);
  return (
    <div style={{ padding: "var(--space-9)", maxWidth: 1200, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: "var(--space-9)" }}>
      <PageHeader title="Styleguide Orvya" subtitle="Componentes do design system (packages/ui)" actions={<IconButton label="Atualizar"><Icon name="refresh" size={18} /></IconButton>} />

      <Card title="Busca e filtros reutilizáveis">
        <SearchField inputLabel="Pesquisar exemplos" value={search} onChange={(value) => setSearch(value)} actions={<MultiSelectFilter label="Categorias" value={filters} options={[{ value: 'a', label: 'Categoria A' }, { value: 'b', label: 'Categoria B' }]} onChange={setFilters} />} />
      </Card>
      <Card title="Estados e drawer">
        <div className="stack-sm">
          <ProgressBar label="Armazenamento usado" value={65} />
          <ErrorState description="Exemplo de falha recuperável." onRetry={() => toast.info('Nova tentativa solicitada.')} />
          <Button variant="outline" onClick={() => setDrawer(true)}>Abrir drawer</Button>
        </div>
      </Card>
      <Modal open={drawer} placement="drawer" title="Detalhes" onClose={() => setDrawer(false)}><Field label="Nome"><TextInput /></Field></Modal>
      <Card title="Botões">
        <div className="row">
          <Button icon={<Icon name="add" size={16} />}>Adicionar primeira tarefa</Button>
          <Button variant="default" size="sm">Contratar</Button>
          <Button variant="outline">Adicionar tarefa</Button>
          <Button variant="outline" iconRight={<Icon name="keyboard_arrow_down" size={14} />}>Por semana</Button>
          <Button variant="link">Salvar</Button>
          <Button variant="link">Cancelar</Button>
          <Button variant="destructive">Excluir mesmo assim</Button>
          <Button variant="secondary">Secundário</Button>
          <Button loading>Salvando</Button>
          <Button disabled>Desabilitado</Button>
          <IconButton label="Mais ações"><Icon name="more_vert" size={18} /></IconButton>
          <AddButton label="Adicionar tarefa" />
        </div>
      </Card>

      <Card title="Ícones — Lucide 1.72.0">
        <div className="row" role="list" aria-label="Exemplos de ícones">
          {ICONS.map((name) => (
            <Tooltip key={name} content={name}><span role="listitem" tabIndex={0}><Icon name={name} /></span></Tooltip>
          ))}
        </div>
        <div className="row" style={{ marginTop: 'var(--space-5)' }}>
          <IconButton label="Marcar como importante" aria-pressed={important} onClick={() => setImportant((value) => !value)}>
            <Icon name="star" filled={important} className={important ? 'text-destructive' : undefined} />
          </IconButton>
          <span>Alternar destaque</span>
          <Icon name="info" aria-label="Informação sobre os ícones" />
        </div>
      </Card>

      <Card title="Campos">
        <FormRow>
          <Field label="Título" required htmlFor="sg1" counter={{ value: 12, max: 116 }}>
            <TextInput id="sg1" placeholder="Digite o título" />
          </Field>
          <Field label="Com erro" required htmlFor="sg2" error="Obrigatório">
            <TextInput id="sg2" invalid />
          </Field>
          <Field label="Seleção">
            <Select options={[{ value: '0', label: 'Baixa' }, { value: '1', label: 'Média' }, { value: '2', label: 'Alta' }]} />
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
            <Autocomplete value={ac} onChange={setAc} creatable load={async (q) => OPTIONS.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()))} placeholder="Encontre um contato" />
          </Field>
        </FormRow>
        <div style={{ marginTop: "var(--space-5)" }} className="stack-sm">
          <Field label="Descrição">
            <Textarea placeholder="Digite a descrição da tarefa" />
          </Field>
          <div className="row">
            <Checkbox label="Dia inteiro" defaultChecked />
            <Switch checked={sw} onChange={setSw} label="Ativo" />
            <Segmented value={seg} onChange={setSeg} options={[{ value: 'PF', label: 'Pessoa física' }, { value: 'PJ', label: 'Pessoa jurídica' }]} />
            <RadioGroup value={radio} onChange={setRadio} options={[{ value: 'A', label: 'A receber' }, { value: 'B', label: 'Recebida' }]} />
          </div>
          <RepeatableRows items={rows} onChange={setRows} empty={() => ({ v: '' })} addLabel="Adicionar telefone" render={(it, up) => <MaskedInput mask="phone" aria-label="Telefone" value={it.v} onChange={(v) => up({ v })} placeholder="(00) 00000-0000" />} />
          <RichTextEditor value={html} onChange={setHtml} />
          <FileDrop files={files} onChange={setFiles} />
          <MiniCalendar value={date} onSelect={setDate} shortcuts={[{ label: 'Hoje', iso: new Date().toISOString().slice(0, 10) }]} />
        </div>
      </Card>

      <Card title="Abas, chips e badges">
        <Tabs idPrefix="tabs-styleguidepage-1" value={tab} onChange={setTab} items={[{ key: 'a', label: 'Resumo' }, { key: 'b', label: 'Atividades' }, { key: 'c', label: 'Histórico' }]} /><TabPanel idPrefix="tabs-styleguidepage-1" value={tab}>
        <div className="row" style={{ marginTop: "var(--space-5)" }}>
          <Chip filter onRemove={() => undefined}>Responsável: Eu</Chip>
          <Badge tone="success">Ativo</Badge>
          <Badge tone="neutral">Cliente principal</Badge>
          <Counter value={3} />
          <Counter value={2} red />
          <Counter value={16} />
          <Counter value={128} red />
          <Avatar me />
          <Avatar name="Ana Lima" />
          <AddLink onClick={() => undefined}>Adicionar cliente</AddLink>
        </div>
      </TabPanel></Card>

      <div className="grid-2">
        <Card title="Card KPI" icon={<Illustration name="money" size={28} />} meta="Atualizado às 18:38">
          <KpiRow>
            <Kpi label="Total lançado (bruto)" value="R$ 0,00" />
            <Kpi label="Atrasadas" value="2" tone="danger" />
            <Kpi label="Recebido" value="R$ 1.250,00" tone="success" />
          </KpiRow>
        </Card>
        <Card title="Lista de definição">
          <DescriptionList items={[['Valor da causa', 'R$ 15.800,00'], ['Distribuído em', '15/09/2026'], ['Juízo', '1ª Vara Cível / Foro Central']]} />
        </Card>
      </div>

      <Card title="Gráficos">
        <ChartContainer config={{ total: { label: 'Atividades', color: 'var(--chart-1)' } }} className="h-48 w-full aspect-auto">
          <BarChart accessibilityLayer data={[{ month: 'Ago', total: 18 }, { month: 'Set', total: 27 }, { month: 'Out', total: 36 }]}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="month" tickLine={false} axisLine={false} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar dataKey="total" fill="var(--chart-1)" radius={4} />
          </BarChart>
        </ChartContainer>
      </Card>

      <Card title="Tabela">
        <BulkBar count={sel.length} total={2} onSelectAll={() => setSel(['1', '2'])} onClear={() => setSel([])} actions={[{ label: 'Exemplo de ação em lote', onClick: () => toast.info('Ação de demonstração.') }]} />
        <Table
          selectable
          selected={sel}
          onSelectedChange={setSel}
          rowKey={(r) => r.id}
          rows={[{ id: '1', name: 'Maria Souza', phone: '(11) 98888-7777' }, { id: '2', name: 'Construtora Horizonte', phone: '' }]}
          columns={[{ key: 'name', header: 'Nome', render: (r) => r.name, sortable: true }, { key: 'phone', header: 'Telefone', width: COLUMN_WIDTH.code, render: (r) => r.phone || <span className="muted">Nenhum telefone</span> }]}
        />
        <Pagination page={1} pageSize={30} total={134} onPage={() => undefined} onPageSize={() => undefined} />
        <Table rowKey={() => 'x'} rows={[]} loading columns={[{ key: 'a', header: 'Carregando', render: () => null }]} />
      </Card>

      <Card title="Feedback">
        <div className="row">
          <Button onClick={() => toast.success('O contato foi excluído.', { label: 'Desfazer', onClick: () => undefined })}>Toast sucesso</Button>
          <Button variant="destructive" onClick={() => toast.error('Revise os campos indicados')}>Toast erro</Button>
          <Button variant="outline" onClick={() => toast.info('Os processos selecionados estão sendo encerrados.')}>Toast info</Button>
          <Button variant="outline" onClick={() => void toast.promise(new Promise((resolve) => setTimeout(resolve, 2000)), { loading: 'Atualizando 50 processos…', success: '50 processos atualizados com sucesso.' })}>Toast processando</Button>
          <Button variant="outline" onClick={() => toast.warning('Revise os dados antes de continuar.')}>Toast alerta</Button>
          <Button variant="outline" title="Dica com posicionamento automático, acessível pelo mouse e pelo teclado.">Tooltip</Button>
          <Button variant="outline" onClick={() => confirm({ title: 'Deseja excluir este processo?', message: 'Esta ação não pode ser desfeita.', confirmLabel: 'Excluir mesmo assim', danger: true })}>Confirmação</Button>
          <Button variant="outline" onClick={() => confirm({ title: 'Excluir escritório?', typeToConfirm: 'Silva & Associados', danger: true, confirmLabel: 'Excluir' })}>Digite para confirmar</Button>
          <Button variant="outline" onClick={() => setModal(true)}>Modal de tarefa</Button>
          <Dropdown trigger={(p) => <Button variant="outline" iconRight={<Icon name="keyboard_arrow_down" size={14} />} {...p}>Menu</Button>} items={[{ label: 'Editar' }, { label: 'Editar quadro', disabled: true }, { separator: true }, { label: 'Excluir', danger: true }]} />
        </div>
        <div style={{ marginTop: "var(--space-5)" }} className="stack-sm">
          <Banner action={<Button>Conhecer planos</Button>}>Módulo exclusivo dos planos pagos, mas você pode testar agora.</Banner>
          <Banner tone="gray" title="Este processo ainda não tem um honorário registrado" action={<><Button>Adicionar honorário</Button><Button variant="outline">Lembrar depois</Button></>}>Registrar agora evita retrabalho.</Banner>
          <Spinner />
          <Skeleton count={3} />
        </div>
      </Card>

      <Card title="Estado vazio">
        <EmptyState illustration="tasks" title="Comece adicionando suas atividades" description="Organize o seu dia a dia e o da sua equipe." action={<Button icon={<Icon name="add" size={16} />}>Adicionar atividade</Button>} learnMore={<a href="#saiba">Saiba mais sobre a Área de trabalho</a>} />
        {/* Todas as ilustrações, com o nome usado em `illustration`. */}
        <div data-testid="illustration-gallery" className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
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
        footer={<><Button variant="outline" onClick={() => setModal(false)}>Cancelar</Button><Button variant="default">Salvar</Button></>}
      >
        <Field label="Descrição da tarefa" required>
          <Textarea placeholder="Digite a descrição da tarefa" />
        </Field>
      </Modal>
      <ChecklistWidget title="Processos" steps={[ { key: 'b', label: 'Marque como importante', done: false }, { key: 'c', label: 'Busque pelo tribunal', done: false }, { key: 'd', label: 'Acesse um processo', done: true }]} footer={<AddLink onClick={() => undefined}>Convide colaboradores</AddLink>} />
    </div>
  );
}
