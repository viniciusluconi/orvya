import { useRef, useState, type ReactNode } from 'react';
import { Icon, IconButton, Popover } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h4 className="m-0 text-sm font-semibold text-foreground">{title}</h4>
    {children}
  </section>
);

const Code = ({ children }: { children: ReactNode }) => (
  <span className="font-medium whitespace-nowrap text-foreground tabular-nums">{children}</span>
);

/** Conta de exemplo: o que se digita e o resultado, conferidos com `parseTimeExpression` (shared/calc/rgps/time.ts). */
const EXAMPLES: { expr: string; result: string; note: string }[] = [
  { expr: '3a 5m 3d + 10a 0m 4d', result: '13a 5m 7d', note: 'soma de dois períodos (4.837 dias)' },
  { expr: '10a - 2a 6m', result: '7a 6m 0d', note: 'desconto de um período (2.700 dias)' },
  { expr: '01/03/1990 a 01/04/1990', result: '1m 0d', note: 'tempo entre duas datas (30 dias)' },
  { expr: '01/03/1990 a 01/04/1990 + 5m', result: '6m 0d', note: 'datas e tempo na mesma conta (180 dias)' },
];

/** Tecla em miniatura, nas cores do teclado: operações em azul, limpar em vermelho e as demais em cinza. */
const Key = ({ children }: { children: string }) => (
  <kbd
    className={cn(
      'inline-flex h-6 min-w-6 items-center justify-center rounded-control-sm px-1.5 font-sans text-xs leading-none font-medium',
      children === 'C'
        ? 'bg-destructive text-white'
        : ['+', '−', '='].includes(children)
          ? 'bg-primary-action text-primary-foreground'
          : 'bg-secondary text-secondary-foreground',
    )}
  >
    {children}
  </kbd>
);

const KEYS: { keys: string[]; text: string }[] = [
  { keys: ['a', 'm', 'd'], text: 'marcam anos, meses e dias depois do número.' },
  { keys: ['+', '−'], text: 'somam ou descontam o próximo período.' },
  { keys: ['±'], text: 'inverte o sinal do último período digitado.' },
  { keys: ['='], text: 'calcula, guarda a conta no histórico e limpa o campo. Enter faz o mesmo.' },
  { keys: ['C'], text: 'apaga a expressão e todo o histórico.' },
];

/**
 * Ajuda da soma de tempo: o "!" ao lado do título abre um painel branco, grande, com a explicação da calculadora (24/12/2026,
 * pedido do dono). Abre no clique, prende o foco e fecha no X, no Esc ou no clique fora.
 */
export function TimeSumHelp() {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton
        ref={anchor}
        label="Como funciona a soma de tempo"
        className="no-fill relative size-4! min-w-0 bg-transparent! p-0 text-muted-foreground after:absolute after:-inset-1.5 after:content-[''] hover:text-foreground aria-expanded:text-foreground pointer-coarse:after:-inset-3 [&_:is(svg,[data-symbol])]:size-4!"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="exclamation" />
      </IconButton>
      <Popover
        anchor={anchor}
        open={open}
        onClose={() => setOpen(false)}
        role="dialog"
        label="Como funciona a soma de tempo"
        trapFocus
        sideOffset={8}
        className="max-h-[min(40rem,var(--radix-popover-content-available-height))] w-[30rem] bg-background"
      >
        <div className="flex flex-col gap-8 p-6 text-sm leading-5 text-muted-foreground">
          <div className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-4">
              <h3 className="m-0 text-lg leading-snug font-medium text-foreground">
                Como funciona a soma de tempo
              </h3>
              <IconButton
                label="Fechar"
                className="close-button -mt-1 -mr-2 shrink-0"
                onClick={() => setOpen(false)}
              >
                <Icon name="times" />
              </IconButton>
            </div>
            <p className="m-0">
              Soma e desconta períodos de tempo, como os vínculos de um segurado, e mostra o total em anos,
              meses e dias e em número de dias.
            </p>
          </div>
          <Section title="Como digitar">
            <ul className="m-0 list-disc space-y-0.5 pl-5">
              <li>
                <strong className="font-medium text-foreground">Tempo:</strong> números seguidos de{' '}
                <Code>a</Code>, <Code>m</Code> ou <Code>d</Code>, separados por espaço, como{' '}
                <Code>3a 5m 3d</Code>. Só uma parte também vale: <Code>5m</Code>.
              </li>
              <li>
                <strong className="font-medium text-foreground">Datas:</strong> início e fim separados por{' '}
                <Code>a</Code>, com espaço dos dois lados, como <Code>01/03/1990 a 01/04/1990</Code>. Digite
                as datas pelo teclado do computador ou do celular.
              </li>
            </ul>
          </Section>
          <Section title="Exemplos">
            <dl className="m-0 divide-y divide-border rounded-lg border border-border">
              {EXAMPLES.map((example) => (
                <div key={example.expr} className="px-3 py-2">
                  <dt className="flex flex-wrap justify-between gap-x-4 font-medium text-foreground tabular-nums">
                    <span>{example.expr}</span>
                    <span>= {example.result}</span>
                  </dt>
                  <dd className="m-0 text-xs">{example.note}</dd>
                </div>
              ))}
            </dl>
          </Section>
          <Section title="Teclas">
            <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-2">
              {KEYS.map(({ keys, text }) => (
                <div key={keys.join()} className="contents">
                  <dt className="flex gap-1">
                    {keys.map((key) => (
                      <Key key={key}>{key}</Key>
                    ))}
                  </dt>
                  {/* 2 px acima centralizam a primeira linha (20 px) com a tecla (24 px). */}
                  <dd className="m-0 pt-0.5">{text}</dd>
                </div>
              ))}
            </dl>
          </Section>
          <Section title="Como o tempo é contado">
            <ul className="m-0 list-disc space-y-0.5 pl-5">
              <li>
                Todo ano vale 360 dias e todo mês vale 30 dias. Por isso, <Code>45d</Code> aparece como{' '}
                <Code>1m 15d</Code>.
              </li>
              <li>
                O tempo entre datas segue a função DIAS360 do Excel e pode diferir da contagem por dias
                corridos.
              </li>
              <li>
                A data final não entra na conta: de <Code>10/01/2020 a 20/01/2020</Code> são 10 dias. Para
                incluir o último dia, some <Code>1d</Code>.
              </li>
              <li>
                Períodos que coincidem são contados duas vezes: a calculadora não desconta a concomitância.
              </li>
            </ul>
          </Section>
          <p className="m-0">
            O resultado aparece enquanto você digita. O histórico guarda as 20 últimas contas e some ao sair
            da página.
          </p>
        </div>
      </Popover>
    </>
  );
}
