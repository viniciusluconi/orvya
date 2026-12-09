# Orvya UI — convenções para construir telas

Software jurídico brasileiro (processos, clientes, prazos, honorários). Escreva todo texto de interface em **português do Brasil**, com dados realistas (nomes, CNJ `0012345-67.2026.8.26.0100`, valores `R$ 15.800,00`, datas `dd/mm/aaaa`).

## Setup obrigatório

Envolva a árvore inteira em `FeedbackProvider`. Ele monta o `Toaster` e o `TooltipProvider`; sem ele, `useToast()`/`useConfirm()` lançam erro ("FeedbackProvider ausente") e a prop `title` de `Button`/campos não vira tooltip.

```jsx
const { FeedbackProvider, useToast, useConfirm } = window.OrvyaUI;
<FeedbackProvider>
  <App />
</FeedbackProvider>;
// dentro: const toast = useToast(); toast.success('Contato excluído.', { label: 'Desfazer', onClick });
// const ok = await useConfirm()({ title: 'Excluir processo?', message: 'Não pode ser desfeito.', danger: true, confirmLabel: 'Excluir' });
```

## Identidade visual (v1.0)

- **Cores**. O logo usa Azul Orvya (`--identity-brand`). A interface usa os azuis do SEEU e só cinzas puros (R = G = B) nos neutros e no Marinho, nos tokens do Orvya. Azul primário em ícones e gráficos, Azul Profundo em botões primários (`bg-button-primary`, Céu no tema escuro), links e controles ativos (`bg-primary-action`, `text-primary-text`), o cinza `#202124` do Astrea no texto (`text-foreground`), Marinho nos fundos escuros, Céu nos destaques sobre Marinho, Bruma nas superfícies e seleção (`bg-primary-soft`, `bg-accent`) e Grafite no texto secundário (`text-muted-foreground`). Status têm texto ou ícone e usam `bg-success-soft text-success-soft-foreground` ou os equivalentes `warning` e `destructive`.
- **Tipografia**: Roboto em toda a interface, com peso 400 (`font-normal`) nos títulos. Nos títulos de PageHeader, card e modal, `font-heading` ajusta o espaçamento.
- **Forma**: botões, filtros e campos com 38 px de altura (o tamanho compacto `sm` é o padrão do `Button`; não há `size="default"` nem `size="icon"`: use `icon-sm`) e 8 px de raio nos quatro cantos, como no Astrea; os botões com fundo têm 20 px de padding lateral e texto de 12 px em negrito e caixa alta (xs 31 px e 16 px; lg 40 px e 20 px), com o outline, o secundário e o filtro no cinza claro (`bg-secondary`) e texto no cinza 600 (`text-secondary-foreground`); campos com a borda azul no hover e no foco, com o anel liso de 2 px; menus sem seta, a 4 px do botão; superfícies com 8 px; badges com fundo transparente, contorno de 1 px no tom do texto, raio de 4 px e texto de 9 px em caixa alta.
- **Marca**: `Logo` (versões `theme`, `white`, `sky`, `navy`), `LogoSymbol` e `SuperAdminLogo` (`stacked`, `tone="negative"`). Nunca recrie o logo com texto, não o gire nem aplique sombra.

## Estilo: Tailwind v4 PRÉ-COMPILADO

O CSS (`styles.css` → `_ds_bundle.css`) foi compilado a partir do app: **só existem as classes que o app já usa**. Não há JIT, então uma classe inventada simplesmente não aplica nada. Use apenas o vocabulário abaixo (verificado) e, para o resto, `style={{ … 'var(--token)' }}`.

| Família        | Classes que existem                                                                                                                                                                                                                                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cor (papéis)   | `bg-background` `bg-card` `bg-muted` `bg-secondary` `bg-accent` `bg-button-primary` `bg-primary-action` `bg-primary-soft` `bg-destructive` `text-foreground` `text-muted-foreground` `text-primary-text` `text-primary-foreground` `text-success` `text-warning` `text-destructive` `border` `border-border` `border-input` |
| Tipografia     | `text-xs` `text-sm` (corpo padrão, 14px) `text-base` `text-lg` `text-xl` `text-2xl` `text-3xl`; `font-medium` `font-semibold`; `tabular-nums` `truncate`                                                                                                                                                                    |
| Layout         | `flex` `flex-col` `grid` `grid-cols-2` `items-center` `justify-between` `flex-1` `min-w-0` `w-full` `max-w-md` `max-w-2xl` `gap-1/2/3/4/6/8` `p-2/3/4/6` `px-3/4/6` `py-2/3` `mt-4` `mb-4` `space-y-4` `rounded-md/lg/xl/full` `divide-y` `border-b`                                                                        |
| Classes do app | `stack` (coluna, gap 20px) `stack-sm` (coluna, 12px) `row` (linha com wrap, 8px) `grid-2` (2 colunas que viram 1 no mobile) `muted` `page-toolbar` (barra de filtros + busca)                                                                                                                                               |

**Não existem:** `bg-primary` (use `bg-primary-action`), `font-bold` (use `font-semibold`), `shadow-*` (o tema não tem sombras), `bg-chart-*`, `grid-cols-3`. Cor primária fora das classes: `var(--primary)`. Espaçamento: `var(--space-1…12)` (2–44px). Nunca use hex.

## Onde está a verdade

- `tokens/theme.css`: papéis semânticos e o mapeamento `@theme inline` (cada `--color-X` vira `bg-X`/`text-X`). `tokens/identity.css`: escala da marca `--identity-primary-50…950`. `tokens/layout.css`: `--space-*`, `--control-h-*`, `--size-*`.
- Cards de fundação: `components/foundations/{Colors,Typography,Spacing}`.
- Cada componente: `components/<grupo>/<Nome>/<Nome>.prompt.md` (exemplos) e `.d.ts` (props).

## Armadilhas dos componentes

- Os `.d.ts` omitem atributos HTML nativos, mas `TextInput`, `Textarea`, `Select`, `PasswordInput` e `Button` aceitam todos (`placeholder`, `value`, `onChange`, `disabled`, `type`, `defaultValue`).
- Formulário = `Field` (label, `required`, `error`, `hint`, `counter`) em volta do controle; agrupe com `FormStack` e `FormRow cols={2|3}`. `Select` é nativo: `options={[{ value, label }]}`.
- `Icon name="…"` usa os nomes do catálogo do app (`plus`, `pencil`, `trash-alt`, `search`, `calendar-alt`, `angle-down`, `ellipsis-v`), do SF Symbols 27 (Regular) em SVG embutido. `size` aceita só a escala `xs` 16 px (texto de 12–13 px), `sm` 18 px (texto de 14 px; o padrão), `md` 20 px (ícone sozinho, menu lateral, status de avisos), `lg` 24 px (blocos de 40 px), `xl` 32 px e `2xl` 40 px; dentro de botões, menus, campos, abas e badges não passe `size` (o componente define o tamanho, incluindo 11 px nos badges). Cor por classe (`text-muted-foreground`, `text-success`…). Ações só com ícone: `IconButton label="…"` (o label é obrigatório e vira tooltip).
- `Table` recebe `columns` (`{ key, header, render, align, width: COLUMN_WIDTH.primary|date|money… }`) e `rows`, com `rowKey`. Abaixo de 1024px de viewport vira lista de cartões.
- `ProgressBar`: `label` é sempre o nome acessível. Para exibi-lo na tela, use `showLabel` (e `showValue` para o percentual): `<ProgressBar label="Armazenamento usado" value={65} showLabel showValue />`. Sem essas props, a barra sozinha é `flex-1` e colapsa se for filha direta de um `flex-col`: envolva-a num bloco.
- Seleção com busca: `Autocomplete` (assíncrono, `load(q) => Promise<{ id, label, sublabel? }[]>`, `value`/`onChange` com o objeto) para registros grandes (processos, contatos); `Select` (`options`, com `onCreate` para permitir cadastro e `leadingIcon` para ícone decorativo) para listas locais; `MultiSelectFilter` (`label`, `value: string[]`, `options`) dentro de `page-toolbar` para filtros. Valores: `MoneyInput` (string decimal `"15800.00"`), `DateInput` (ISO `"2026-11-18"`) e `TimeInput` (`"14:30"`). Para um compromisso com data e hora, use `DateInput` com `timeFields`: o primeiro horário é digitado no próprio campo com a máscara `dd/mm/aaaa hh:mm`.
- Dica: envolva qualquer elemento em `<Tooltip content="…">`, ou use a prop `title` de `Button`/`IconButton`.

## Exemplo idiomático

```jsx
const { PageHeader, Card, Table, Badge, Button, Icon, COLUMN_WIDTH } = window.OrvyaUI;
<div className="stack" style={{ padding: 'var(--space-9)' }}>
  <PageHeader
    title="Processos"
    subtitle="134 processos ativos"
    actions={<Button icon={<Icon name="plus" size={16} />}>Novo processo</Button>}
  />
  <Card title="Em andamento">
    <Table
      caption="Processos"
      rowKey={(r) => r.id}
      rows={rows}
      columns={[
        { key: 'title', header: 'Processo', width: COLUMN_WIDTH.primary, render: (r) => r.title },
        { key: 'status', header: 'Situação', render: (r) => <Badge tone="success">Ativo</Badge> },
        {
          key: 'value',
          header: 'Valor da causa',
          align: 'right',
          width: COLUMN_WIDTH.money,
          render: (r) => r.value,
        },
      ]}
    />
  </Card>
</div>;
```
