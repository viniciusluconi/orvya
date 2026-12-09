import { TableSurface } from '@orvya/ui';

// TableSurface owns the <table> + caption; header/body rows are plain table
// elements styled like the DS's own table parts (the same classes @orvya/ui uses).
// Cabeçalho como o TableHead do design system (listas do Astrea): Roboto de 12 px em semibold, caixa alta e Grafite.
const th =
  'h-11.5 px-[var(--size-list-cell-padding)] first:pl-[var(--size-list-inset)] last:pr-[var(--size-list-inset)] text-left align-middle font-sans text-xs font-semibold uppercase whitespace-nowrap text-muted-foreground';
// Células com o respiro de 16 px do TableCell.
const td =
  'px-[var(--size-list-cell-padding)] py-4 first:pl-[var(--size-list-inset)] last:pr-[var(--size-list-inset)] align-middle whitespace-nowrap';
// Divisória entre as linhas (`--divider`), como o TableRow.
const tr = 'border-b border-divider transition-colors hover:bg-list-hover';

const LIMITS = [
  ['Usuários', '8', '10', 'Incluído no plano'],
  ['Processos monitorados', '412', '500', 'Exceção concedida até 31/12/2026'],
  ['Armazenamento', '18,4 GB', '50 GB', 'Incluído no plano'],
];

export const Matrix = () => (
  <TableSurface compact caption="Limites do escritório">
    <thead className="[&_tr]:border-b [&_tr]:border-border">
      <tr className={tr}>
        {['Limite', 'Uso', 'Limite efetivo', 'Origem'].map((h) => (
          <th key={h} scope="col" className={th}>
            {h}
          </th>
        ))}
      </tr>
    </thead>
    <tbody className="[&_tr:last-child]:border-0">
      {LIMITS.map((row) => (
        <tr key={row[0]} className={tr}>
          {row.map((c, i) => (
            <td key={i} className={td}>
              {c}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </TableSurface>
);

export const CashFlow = () => (
  <TableSurface caption="Fluxo de caixa de 2026">
    <thead className="[&_tr]:border-b [&_tr]:border-border">
      <tr className={tr}>
        <th scope="col" className={th}>
          Descrição
        </th>
        {['Set', 'Out', 'Nov'].map((m) => (
          <th key={m} scope="col" className={`${th} text-right`}>
            {m}
          </th>
        ))}
      </tr>
    </thead>
    <tbody className="[&_tr:last-child]:border-0">
      {[
        ['Honorários contratuais', 'R$ 32.400,00', 'R$ 35.100,00', 'R$ 28.900,00'],
        ['Honorários de êxito', 'R$ 12.000,00', 'R$ 0,00', 'R$ 18.750,00'],
        ['Despesas processuais', '− R$ 2.310,00', '− R$ 1.870,00', '− R$ 2.040,00'],
      ].map((row) => (
        <tr key={row[0]} className={tr}>
          {row.map((c, i) => (
            <td key={i} className={`${td} ${i ? 'text-right tabular-nums' : ''}`}>
              {c}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </TableSurface>
);
