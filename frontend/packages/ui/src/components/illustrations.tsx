import type { ReactNode } from 'react';

/*
 * Ilustrações dos estados vazios, do suporte e dos avisos: cenas em SVG próprias, sem pessoas, uma para cada lugar
 * do app. Grade de 240×160; as cores vêm das classes de illustrations.css (paleta da identidade, com o tema escuro).
 */

const Stage = ({ children }: { children: ReactNode }) => (
  <>
    <circle className="i-bg" cx="120" cy="78" r="62" />
    <ellipse className="i-floor" cx="120" cy="141" rx="72" ry="6" opacity="0.8" />
    {children}
  </>
);

/** Brilho de quatro pontas. */
const Spark = ({ x, y, s = 5, c = 'i-accent' }: { x: number; y: number; s?: number; c?: string }) => (
  <path
    className={c}
    d={`M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z`}
  />
);
const Dot = ({ x, y, r = 3, c = 'i-accent' }: { x: number; y: number; r?: number; c?: string }) => (
  <circle className={c} cx={x} cy={y} r={r} />
);
/** Linhas de texto. */
const Lines = ({
  x,
  y,
  widths,
  gap = 9,
  h = 4,
  c = 'i-text',
}: {
  x: number;
  y: number;
  widths: number[];
  gap?: number;
  h?: number;
  c?: string;
}) => (
  <>
    {widths.map((w, i) => (
      <rect key={i} className={c} x={x} y={y + i * gap} width={w} height={h} rx={h / 2} />
    ))}
  </>
);
const Sheet = ({
  x,
  y,
  w,
  h,
  r = 6,
  transform,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  r?: number;
  transform?: string;
}) => (
  <rect
    className="i-paper s-line"
    x={x}
    y={y}
    width={w}
    height={h}
    rx={r}
    strokeWidth={1.5}
    transform={transform}
  />
);
const Check = ({
  x,
  y,
  s = 1,
  c = 's-white',
  w = 3,
}: {
  x: number;
  y: number;
  s?: number;
  c?: string;
  w?: number;
}) => (
  <path
    className={`i-none ${c}`}
    strokeWidth={w}
    d={`M${x - 6 * s} ${y}l${4 * s} ${4 * s}l${8 * s} ${-8 * s}`}
  />
);
/** Pessoa genérica (cabeça e ombros), sem traços de gênero. */
const Avatar = ({ cx, cy, r, c = 'i-accent' }: { cx: number; cy: number; r: number; c?: string }) => (
  <>
    <circle className={c} cx={cx} cy={cy} r={r} />
    <circle className="i-paper" cx={cx} cy={cy - r * 0.3} r={r * 0.34} />
    <path
      className="i-paper"
      d={`M${cx - r * 0.62} ${cy + r * 0.62}a${r * 0.62} ${r * 0.5} 0 0 1 ${r * 1.24} 0Z`}
    />
  </>
);
/** Cifrão desenhado em traço (centro x, y). */
const Dollar = ({
  x,
  y,
  s = 1,
  c = 's-white',
  w = 2.4,
}: {
  x: number;
  y: number;
  s?: number;
  c?: string;
  w?: number;
}) => (
  <path
    className={`i-none ${c}`}
    strokeWidth={w}
    d={`M${x + 5 * s} ${y - 6.5 * s}c${-1.4 * s} ${-1.6 * s} ${-3.2 * s} ${-2.5 * s} ${-5.3 * s} ${-2.5 * s}c${-3 * s} 0 ${-5.2 * s} ${1.7 * s} ${-5.2 * s} ${4 * s}c0 ${5.6 * s} ${10.8 * s} ${3 * s} ${10.8 * s} ${8.9 * s}c0 ${2.4 * s} ${-2.4 * s} ${4.1 * s} ${-5.6 * s} ${4.1 * s}c${-2.4 * s} 0 ${-4.5 * s} ${-1 * s} ${-6 * s} ${-2.7 * s}M${x} ${y - 12 * s}v${3 * s}M${x} ${y + 9 * s}v${3 * s}`}
  />
);
/** Prédio com frontão e colunas (tribunal, banco). */
const Building = ({ roof = 'i-deep', beam = 'i-primary' }: { roof?: string; beam?: string }) => (
  <>
    <path className={roof} d="M120 30l60 26H60Z" />
    <rect className={beam} x="64" y="56" width="112" height="8" rx="2" />
    {[74, 94, 114, 134, 154].map((x) => (
      <rect key={x} className="i-paper s-line" x={x} y="66" width="12" height="46" rx="2" strokeWidth={1.5} />
    ))}
    <rect className={beam} x="62" y="112" width="116" height="8" rx="2" />
    <rect className={roof} x="56" y="120" width="128" height="10" rx="3" />
  </>
);

const zigzag = 'l-5 6-5-6'.repeat(8);

export const ILLUSTRATIONS = {
  /** Caixa de entrada vazia (genérico). */
  empty: (
    <Stage>
      <path className="i-deep" d="M76 90l16-24h56l16 24Z" />
      <Sheet x={96} y={40} w={48} h={54} r={5} />
      <Lines x={104} y={50} widths={[32, 24, 28]} />
      <path className="i-primary" d="M68 90h32a20 11 0 0 0 40 0h32v34a8 8 0 0 1-8 8H76a8 8 0 0 1-8-8Z" />
      <Spark x={60} y={50} />
      <Spark x={184} y={62} s={4} />
      <Dot x={176} y={38} c="i-primary" />
      <Dot x={58} y={110} r={2.5} />
    </Stage>
  ),
  /** Tarefas e checklists. */
  tasks: (
    <Stage>
      <rect className="i-deep" x="80" y="32" width="80" height="104" rx="10" />
      <rect className="i-paper" x="88" y="44" width="64" height="84" rx="5" />
      <rect className="i-navy" x="104" y="26" width="32" height="14" rx="5" />
      <circle className="i-paper" cx="120" cy="33" r="3" />
      <rect className="i-ok" x="96" y="56" width="12" height="12" rx="3" />
      <Check x={102} y={62} s={0.55} w={2} />
      <Lines x={114} y={60} widths={[30]} />
      <rect className="i-ok" x="96" y="78" width="12" height="12" rx="3" />
      <Check x={102} y={84} s={0.55} w={2} />
      <Lines x={114} y={82} widths={[24]} />
      <rect className="i-paper s-line" x="96" y="100" width="12" height="12" rx="3" strokeWidth={1.5} />
      <Lines x={114} y={104} widths={[28]} />
      <Spark x={64} y={54} />
      <Spark x={178} y={98} s={4} />
      <Dot x={174} y={46} c="i-primary" />
    </Stage>
  ),
  /** Tudo em dia: nada pendente. */
  'alerts-ok': (
    <Stage>
      <circle className="i-ok-soft" cx="120" cy="78" r="46" />
      <circle className="i-ok" cx="120" cy="78" r="32" />
      <path className="i-none s-white" strokeWidth={7} d="M106 79l9 9 19-19" />
      <Spark x={70} y={44} s={6} />
      <Spark x={176} y={52} />
      <Spark x={168} y={118} s={4} c="i-primary" />
      <Dot x={72} y={112} />
      <Dot x={186} y={86} r={2.5} c="i-primary" />
    </Stage>
  ),
  /** Processos: pasta com peça e balança. */
  matters: (
    <Stage>
      <path
        className="i-deep"
        d="M62 54a6 6 0 0 1 6-6h28l8 9h68a6 6 0 0 1 6 6v58a6 6 0 0 1-6 6H68a6 6 0 0 1-6-6Z"
      />
      <Sheet x={82} y={40} w={76} h={58} r={4} />
      <Lines x={92} y={50} widths={[44, 56, 36]} />
      <path
        className="i-primary"
        d="M58 76a6 6 0 0 1 6-6h112a6 6 0 0 1 6 6l-5 48a6 6 0 0 1-6 5H69a6 6 0 0 1-6-5Z"
      />
      <g className="i-none s-white" strokeWidth={2.5}>
        <path d="M120 88v22M110 111h20M104 93h32M106 93l-5 10M106 93l5 10M134 93l-5 10M134 93l5 10" />
      </g>
      <path className="i-white" d="M99 103h14a7 5 0 0 1-14 0ZM127 103h14a7 5 0 0 1-14 0Z" />
      <circle className="i-white" cx="120" cy="87" r="2.5" />
      <Spark x={186} y={48} />
      <Dot x={56} y={46} c="i-primary" />
    </Stage>
  ),
  /** Contatos e clientes: cartões de contato. */
  contacts: (
    <Stage>
      <rect className="i-paper s-line" x="100" y="38" width="84" height="56" rx="8" strokeWidth={1.5} />
      <Avatar cx={122} cy={62} r={12} c="i-line" />
      <Lines x={142} y={56} widths={[30, 20]} />
      <rect className="i-paper s-line" x="56" y="64" width="104" height="62" rx="8" strokeWidth={1.5} />
      <Avatar cx={84} cy={95} r={17} />
      <Lines x={108} y={84} widths={[40, 30, 34]} gap={10} />
      <circle className="i-primary" cx="160" cy="64" r="12" />
      <path className="i-none s-white" strokeWidth={2.5} d="M160 58v12M154 64h12" />
      <Spark x={64} y={48} />
      <Dot x={190} y={110} r={2.5} c="i-primary" />
    </Stage>
  ),
  /** Agenda e audiências. */
  calendar: (
    <Stage>
      <rect className="i-paper s-line" x="68" y="38" width="104" height="92" rx="10" strokeWidth={1.5} />
      <path className="i-primary" d="M68 48a10 10 0 0 1 10-10h84a10 10 0 0 1 10 10v12H68Z" />
      <rect className="i-navy" x="90" y="30" width="8" height="16" rx="4" />
      <rect className="i-navy" x="142" y="30" width="8" height="16" rx="4" />
      {[74, 90, 106].flatMap((y) =>
        [86, 103, 120, 137, 154].map((x) =>
          x === 137 && y === 90 ? (
            <circle key={`${x}-${y}`} className="i-accent" cx={x} cy={y} r="8" />
          ) : (
            <circle
              key={`${x}-${y}`}
              className={x === 103 && y === 106 ? 'i-deep' : 'i-text'}
              cx={x}
              cy={y}
              r="4"
            />
          ),
        ),
      )}
      <circle className="i-deep" cx="170" cy="118" r="16" />
      <path className="i-none s-white" strokeWidth={2.5} d="M170 109v9l6 4" />
      <Spark x={62} y={52} />
      <Dot x={58} y={112} r={2.5} c="i-primary" />
    </Stage>
  ),
  /** Documentos e modelos. */
  documents: (
    <Stage>
      <Sheet x={104} y={36} w={64} h={84} transform="rotate(8 136 78)" />
      <path
        className="i-paper s-line"
        strokeWidth={1.5}
        d="M76 42a6 6 0 0 1 6-6h40l20 20v70a6 6 0 0 1-6 6H82a6 6 0 0 1-6-6Z"
      />
      <path className="i-line" d="M122 36v14a6 6 0 0 0 6 6h14Z" />
      <Lines x={88} y={64} widths={[40, 44, 30, 38]} gap={10} />
      <rect className="i-primary" x="88" y="108" width="26" height="10" rx="3" />
      <Spark x={64} y={56} />
      <Spark x={180} y={104} s={4} c="i-primary" />
      <Dot x={182} y={40} />
    </Stage>
  ),
  /** Financeiro: carteira e moedas. */
  finance: (
    <Stage>
      <path className="i-deep" d="M160 92v16a16 6 0 0 0 32 0V92Z" />
      <ellipse className="i-accent" cx="176" cy="92" rx="16" ry="6" />
      <path className="i-deep" d="M162 78v12a14 5 0 0 0 28 0V78Z" />
      <ellipse className="i-accent" cx="176" cy="78" rx="14" ry="5" />
      <rect className="i-deep" x="60" y="50" width="92" height="24" rx="8" />
      <rect className="i-primary" x="54" y="60" width="106" height="68" rx="10" />
      <path className="i-none s-accent" strokeWidth={1.5} strokeDasharray="3 4" d="M64 70h56" />
      <path className="i-deep" d="M128 82h32v24h-32a12 12 0 0 1 0-24Z" />
      <circle className="i-accent" cx="132" cy="94" r="4" />
      <Spark x={64} y={40} />
      <Dot x={188} y={52} c="i-primary" />
    </Stage>
  ),
  /** Despesas, adiantamentos e valores em dinheiro. */
  money: (
    <Stage>
      <rect className="i-deep" x="70" y="48" width="112" height="58" rx="7" transform="rotate(-8 126 77)" />
      <rect className="i-primary" x="60" y="64" width="116" height="60" rx="7" />
      <rect className="i-none s-accent" x="67" y="71" width="102" height="46" rx="4" strokeWidth={1.5} />
      <circle className="i-accent" cx="118" cy="94" r="15" />
      <Dollar x={118} y={94} c="s-ink" />
      <circle className="i-accent" cx="78" cy="82" r="3" />
      <circle className="i-accent" cx="158" cy="106" r="3" />
      <Spark x={186} y={60} />
      <Dot x={58} y={52} c="i-primary" />
    </Stage>
  ),
  /** Cobranças: boleto com código de barras. */
  charges: (
    <Stage>
      <path
        className="i-paper s-line"
        strokeWidth={1.5}
        d={`M80 40a6 6 0 0 1 6-6h68a6 6 0 0 1 6 6v88${zigzag}Z`}
      />
      <Lines x={92} y={48} widths={[36, 48]} />
      <rect className="i-line" x="92" y="68" width="56" height="12" rx="4" />
      {[
        [92, 2],
        [96, 4],
        [102, 2],
        [106, 2],
        [110, 5],
        [117, 2],
        [121, 3],
        [126, 2],
        [130, 4],
        [136, 2],
        [140, 3],
        [145, 3],
      ].map(([x, w]) => (
        <rect key={x} className="i-navy" x={x} y="90" width={w} height="22" rx="0.5" />
      ))}
      <circle className="i-primary" cx="162" cy="40" r="15" />
      <Dollar x={162} y={40} s={0.9} />
      <Spark x={62} y={60} />
      <Dot x={184} y={110} r={2.5} c="i-primary" />
    </Stage>
  ),
  /** Faturas emitidas. */
  invoice: (
    <Stage>
      <rect className="i-paper s-line" x="74" y="32" width="92" height="100" rx="7" strokeWidth={1.5} />
      <path className="i-primary" d="M74 39a7 7 0 0 1 7-7h78a7 7 0 0 1 7 7v13H74Z" />
      <rect className="i-white" x="84" y="40" width="34" height="5" rx="2.5" opacity="0.9" />
      {[64, 76, 88].map((y) => (
        <g key={y}>
          <rect className="i-text" x="84" y={y} width="40" height="4" rx="2" />
          <rect className="i-text" x="138" y={y} width="18" height="4" rx="2" />
        </g>
      ))}
      <rect className="i-line" x="84" y="100" width="72" height="1.5" />
      <rect className="i-accent" x="118" y="108" width="38" height="12" rx="6" />
      <circle className="i-ok" cx="166" cy="120" r="13" />
      <Check x={167} y={120} s={0.7} w={2.6} />
      <Spark x={62} y={52} />
      <Dot x={186} y={46} c="i-primary" />
    </Stage>
  ),
  /** Atendimentos: conversa. */
  consultations: (
    <Stage>
      <path
        className="i-paper s-line"
        strokeWidth={1.5}
        d="M62 48a10 10 0 0 1 10-10h76a10 10 0 0 1 10 10v36a10 10 0 0 1-10 10H92l-14 12V94h-6a10 10 0 0 1-10-10Z"
      />
      <Lines x={76} y={52} widths={[56, 64, 40]} gap={10} />
      <path
        className="i-primary"
        d="M112 84a9 9 0 0 1 9-9h50a9 9 0 0 1 9 9v24a9 9 0 0 1-9 9h-4v11l-13-11h-33a9 9 0 0 1-9-9Z"
      />
      {[132, 146, 160].map((x) => (
        <circle key={x} className="i-white" cx={x} cy="96" r="3.5" />
      ))}
      <Spark x={184} y={52} />
      <Dot x={58} y={110} c="i-primary" />
    </Stage>
  ),
  /** Comentários e menções. */
  comments: (
    <Stage>
      <path
        className="i-paper s-line"
        strokeWidth={1.5}
        d="M60 44a10 10 0 0 1 10-10h84a10 10 0 0 1 10 10v40a10 10 0 0 1-10 10h-48l-16 14V94H70a10 10 0 0 1-10-10Z"
      />
      <Avatar cx={82} cy={56} r={11} />
      <Lines x={100} y={50} widths={[48, 34]} />
      <Lines x={72} y={74} widths={[80]} />
      <path
        className="i-primary"
        d="M128 96a8 8 0 0 1 8-8h44a8 8 0 0 1 8 8v20a8 8 0 0 1-8 8h-6v10l-12-10h-26a8 8 0 0 1-8-8Z"
      />
      <Lines x={138} y={100} widths={[36, 24]} c="i-white" />
      <Spark x={190} y={56} />
      <Dot x={56} y={116} c="i-primary" />
    </Stage>
  ),
  /** Notificações. */
  notifications: (
    <Stage>
      <g className="i-none s-accent" strokeWidth={3}>
        <path d="M84 58q-10 18 0 36M156 58q10 18 0 36" />
        <path d="M72 50q-16 26 0 52M168 50q16 26 0 52" opacity="0.6" />
      </g>
      <path
        className="i-primary"
        d="M120 38a6 6 0 0 1 6 6v3a27 27 0 0 1 21 26v21l9 10H84l9-10V73a27 27 0 0 1 21-26v-3a6 6 0 0 1 6-6Z"
      />
      <path className="i-deep" d="M109 108a11 11 0 0 0 22 0Z" />
      <circle className="i-accent s-white" cx="144" cy="52" r="9" strokeWidth={3} />
      <Spark x={190} y={112} s={4} />
      <Dot x={52} y={112} c="i-primary" />
    </Stage>
  ),
  /** Publicações: diário oficial com trecho destacado. */
  publications: (
    <Stage>
      <Sheet x={98} y={38} w={80} h={90} transform="rotate(6 138 83)" />
      <rect className="i-paper s-line" x="62" y="34" width="96" height="98" rx="6" strokeWidth={1.5} />
      <rect className="i-navy" x="72" y="44" width="60" height="8" rx="3" />
      <rect className="i-line" x="72" y="58" width="76" height="2" />
      <rect className="i-accent" x="72" y="66" width="34" height="26" rx="3" />
      <Lines x={112} y={67} widths={[36, 30, 36]} />
      <rect className="i-accent" x="69" y="106" width="72" height="10" rx="3" opacity="0.45" />
      <Lines x={72} y={100} widths={[76, 64, 70]} />
      <circle className="i-paper s-deep" cx="164" cy="112" r="12" strokeWidth={4} />
      <path className="i-none s-deep" strokeWidth={6} d="M173 121l9 9" />
      <Spark x={60} y={48} s={4} />
    </Stage>
  ),
  /** Busca: lupa sobre o documento. */
  search: (
    <Stage>
      <Sheet x={70} y={36} w={76} h={94} />
      <Lines x={82} y={50} widths={[44, 52, 36, 48, 30]} gap={11} />
      <path className="i-none s-navy" strokeWidth={10} d="M164 110l16 16" />
      <circle className="i-paper s-deep" cx="146" cy="92" r="24" strokeWidth={8} />
      <path className="i-none s-accent" strokeWidth={3} d="M134 86a14 14 0 0 1 10-9" />
      <Spark x={60} y={50} />
      <Dot x={182} y={48} c="i-primary" />
    </Stage>
  ),
  /** Nenhum resultado com os filtros aplicados. */
  filter: (
    <Stage>
      <Dot x={104} y={30} r={4} />
      <Dot x={124} y={24} c="i-primary" />
      <Dot x={140} y={32} r={4} c="i-deep" />
      <path className="i-primary" d="M70 48h100l-38 46v32l-24 10V94Z" />
      <ellipse className="i-deep" cx="120" cy="48" rx="50" ry="8" />
      <ellipse className="i-accent" cx="120" cy="48" rx="42" ry="5" />
      <circle className="i-paper s-line" cx="166" cy="114" r="14" strokeWidth={1.5} />
      <path className="i-none s-deep" strokeWidth={3} d="M161 109l10 10M171 109l-10 10" />
      <Spark x={62} y={84} />
    </Stage>
  ),
  /** Registro não encontrado ou excluído. */
  'not-found': (
    <Stage>
      <rect
        className="i-paper s-text"
        x="76"
        y="34"
        width="80"
        height="98"
        rx="8"
        strokeWidth={2}
        strokeDasharray="6 6"
      />
      <Lines x={88} y={50} widths={[40, 52, 30]} gap={11} />
      <circle className="i-primary" cx="152" cy="108" r="22" />
      <path className="i-none s-white" strokeWidth={4.5} d="M145 102a7 7 0 1 1 10 6.3c-2 1-3 2.4-3 4.7" />
      <circle className="i-white" cx="152" cy="120" r="2.6" />
      <Spark x={64} y={50} />
      <Dot x={186} y={60} c="i-primary" />
    </Stage>
  ),
  /** Falha ao carregar. */
  error: (
    <Stage>
      <path
        className="i-paper s-line"
        strokeWidth={1.5}
        d="M86 112a22 22 0 0 1-2-43.9A30 30 0 0 1 142 60a24 24 0 0 1 20 52Z"
      />
      <Lines x={94} y={86} widths={[40, 28]} />
      <path
        className="i-warn"
        d="M150 84a4 4 0 0 1 3.5 2l18 32a4 4 0 0 1-3.5 6h-36a4 4 0 0 1-3.5-6l18-32a4 4 0 0 1 3.5-2Z"
      />
      <path className="i-none s-white" strokeWidth={4} d="M150 98v10" />
      <circle className="i-white" cx="150" cy="116" r="2.4" />
      <Spark x={62} y={50} />
      <Dot x={184} y={58} c="i-primary" />
    </Stage>
  ),
  /** Workflows: etapas encadeadas. */
  workflow: (
    <Stage>
      <rect className="i-paper s-line" x="56" y="48" width="44" height="28" rx="8" strokeWidth={1.5} />
      <Lines x={64} y={56} widths={[28, 18]} />
      <rect className="i-primary" x="136" y="48" width="48" height="28" rx="8" />
      <Lines x={144} y={56} widths={[30, 20]} c="i-white" />
      <rect className="i-deep" x="96" y="100" width="48" height="28" rx="8" />
      <Lines x={104} y={108} widths={[30, 20]} c="i-white" />
      <path className="i-none s-accent" strokeWidth={3} d="M100 62h30M160 76v32a6 6 0 0 1-6 6h-6" />
      <path className="i-accent" d="M130 57l7 5-7 5ZM149 109l-7 5 7 5Z" />
      <circle className="i-ok" cx="144" cy="100" r="8" />
      <Check x={144.5} y={100} s={0.45} w={2} />
      <Spark x={68} y={108} />
      <Dot x={190} y={98} c="i-primary" />
    </Stage>
  ),
  /** Relatórios e gráficos. */
  chart: (
    <Stage>
      <rect className="i-paper s-line" x="60" y="34" width="120" height="96" rx="10" strokeWidth={1.5} />
      <rect className="i-text" x="72" y="46" width="40" height="5" rx="2.5" />
      {[
        [76, 28, 'i-accent'],
        [96, 44, 'i-primary'],
        [116, 34, 'i-accent'],
        [136, 56, 'i-deep'],
        [156, 40, 'i-primary'],
      ].map(([x, h, c]) => (
        <rect
          key={x as number}
          className={c as string}
          x={x as number}
          y={118 - (h as number)}
          width="12"
          height={h as number}
          rx="3"
        />
      ))}
      <path className="i-none s-navy" strokeWidth={2.5} d="M82 82l20-18 20 10 20-22 20 10" />
      {[
        [82, 82],
        [102, 64],
        [122, 74],
        [142, 52],
        [162, 62],
      ].map(([x, y]) => (
        <circle key={x} className="i-paper s-navy" cx={x} cy={y} r="3.5" strokeWidth={2} />
      ))}
      <Spark x={52} y={58} s={4} />
      <Dot x={190} y={44} c="i-primary" />
    </Stage>
  ),
  /** Tribunais e recursos. */
  appeals: (
    <Stage>
      <Building />
      <circle className="i-accent" cx="120" cy="46" r="5" />
      <Spark x={60} y={40} s={4} />
      <Spark x={186} y={88} />
    </Stage>
  ),
  /** Contas e integrações bancárias. */
  bank: (
    <Stage>
      <Building roof="i-primary" beam="i-deep" />
      <circle className="i-accent" cx="170" cy="112" r="16" />
      <Dollar x={170} y={112} s={0.95} c="s-ink" />
      <Spark x={60} y={40} s={4} />
    </Stage>
  ),
  /** Valores e honorários. */
  values: (
    <Stage>
      <path className="i-primary" d="M70 62a8 8 0 0 1 8-8h54l30 30-30 30H78a8 8 0 0 1-8-8Z" />
      <circle className="i-paper" cx="146" cy="84" r="6" />
      <path className="i-none s-deep" strokeWidth={2} d="M150 80q18-24 32-14" />
      <Dollar x={104} y={84} s={1.3} w={3} />
      <path className="i-deep" d="M60 118v8a14 5 0 0 0 28 0v-8Z" />
      <ellipse className="i-accent" cx="74" cy="118" rx="14" ry="5" />
      <Spark x={184} y={104} />
      <Dot x={60} y={44} c="i-primary" />
    </Stage>
  ),
  /** Cálculos judiciais. */
  calculations: (
    <Stage>
      <Sheet x={112} y={38} w={66} h={84} />
      <Lines x={124} y={52} widths={[42, 32, 38, 24]} gap={11} />
      <rect className="i-accent" x="124" y="100" width="30" height="8" rx="4" />
      <rect className="i-deep" x="62" y="44" width="68" height="90" rx="10" />
      <rect className="i-accent" x="70" y="52" width="52" height="20" rx="4" />
      <rect className="i-ink" x="96" y="59" width="20" height="6" rx="3" />
      {[80, 95, 110].flatMap((y) =>
        [72, 90, 108].map((x) => (
          <rect
            key={`${x}-${y}`}
            className={x === 108 && y === 110 ? 'i-primary' : 'i-paper'}
            x={x}
            y={y}
            width="14"
            height="11"
            rx="3"
            opacity={x === 108 && y === 110 ? 1 : 0.92}
          />
        )),
      )}
      <Spark x={186} y={50} />
      <Dot x={56} y={40} c="i-primary" />
    </Stage>
  ),
  /** Anexos e envio de arquivos. */
  attach: (
    <Stage>
      <Sheet x={78} y={40} w={72} h={88} />
      <Lines x={90} y={78} widths={[46, 38, 42]} gap={10} />
      <path className="i-none s-deep" strokeWidth={4} d="M98 30v40a10 10 0 0 0 20 0V36a6 6 0 0 0-12 0v32" />
      <circle className="i-primary" cx="158" cy="104" r="20" />
      <path className="i-none s-white" strokeWidth={3.5} d="M158 114V94M150 102l8-8 8 8" />
      <Spark x={64} y={56} />
      <Dot x={180} y={50} c="i-primary" />
    </Stage>
  ),
  /** Histórico e andamentos. */
  history: (
    <Stage>
      <rect className="i-line" x="86" y="40" width="3" height="86" rx="1.5" />
      {[
        [50, 'i-primary'],
        [82, 'i-accent'],
        [114, 'i-deep'],
      ].map(([y, c]) => (
        <g key={y as number}>
          <circle className={`${c as string} s-line`} cx="87.5" cy={y as number} r="6" strokeWidth={3} />
          <rect
            className="i-paper s-line"
            x="100"
            y={(y as number) - 11}
            width="64"
            height="22"
            rx="5"
            strokeWidth={1.5}
          />
          <rect
            className="i-text"
            x="108"
            y={(y as number) - 4}
            width={y === 82 ? 30 : 40}
            height="4"
            rx="2"
          />
        </g>
      ))}
      <circle className="i-paper s-deep" cx="168" cy="42" r="16" strokeWidth={3} />
      <path className="i-none s-deep" strokeWidth={3} d="M168 33v9l6 4" />
      <Spark x={64} y={62} />
      <Dot x={186} y={110} c="i-primary" />
    </Stage>
  ),
  /** Sugestões e ideias. */
  suggestion: (
    <Stage>
      <g className="i-none s-accent" strokeWidth={3}>
        <path d="M120 24v10M84 38l7 7M156 38l-7 7M70 72h10M160 72h10" />
      </g>
      <circle className="i-accent" cx="120" cy="74" r="32" opacity="0.35" />
      <path
        className="i-primary"
        d="M120 46a26 26 0 0 1 16 46.5c-3 2.4-4 5-4 8.5v3h-24v-3c0-3.5-1-6.1-4-8.5A26 26 0 0 1 120 46Z"
      />
      <path className="i-none s-white" strokeWidth={2.5} d="M112 82l4 6 4-6 4 6 4-6" />
      <rect className="i-deep" x="108" y="106" width="24" height="8" rx="3" />
      <rect className="i-deep" x="111" y="116" width="18" height="7" rx="3" />
      <Dot x={60} y={110} c="i-primary" />
      <Spark x={184} y={104} s={4} />
    </Stage>
  ),
  /** Acesso restrito. */
  lock: (
    <Stage>
      <path className="i-line" d="M120 30l44 16v28c0 28-20 46-44 56-24-10-44-28-44-56V46Z" />
      <path className="i-none s-deep" strokeWidth={9} d="M104 78V68a16 16 0 0 1 32 0v10" />
      <rect className="i-primary" x="92" y="76" width="56" height="42" rx="8" />
      <circle className="i-ink" cx="120" cy="93" r="6" />
      <rect className="i-ink" x="117" y="95" width="6" height="12" rx="3" />
      <Spark x={60} y={48} />
      <Dot x={184} y={60} c="i-primary" />
    </Stage>
  ),
  /** Servidores e infraestrutura. */
  server: (
    <Stage>
      {[40, 72, 104].map((y, i) => (
        <g key={y}>
          <rect className="i-deep" x="78" y={y} width="84" height="26" rx="6" />
          <circle className={i === 1 ? 'i-accent' : 'i-ok'} cx="94" cy={y + 13} r="3.5" />
          <circle className="i-accent" cx="106" cy={y + 13} r="3.5" opacity="0.6" />
          <rect className="i-primary" x="124" y={y + 11} width="28" height="4" rx="2" />
        </g>
      ))}
      <Spark x={62} y={52} />
      <Spark x={180} y={110} s={4} c="i-primary" />
    </Stage>
  ),
  /** Integrações. */
  integrations: (
    <Stage>
      <rect className="i-paper s-line" x="56" y="54" width="48" height="48" rx="12" strokeWidth={1.5} />
      <rect className="i-accent" x="70" y="68" width="20" height="20" rx="5" />
      <rect className="i-primary" x="136" y="54" width="48" height="48" rx="12" />
      <circle className="i-paper" cx="160" cy="78" r="10" />
      <path className="i-none s-deep" strokeWidth={3} strokeDasharray="5 6" d="M104 78h32M120 87v23" />
      <circle className="i-deep" cx="120" cy="78" r="9" />
      <circle className="i-white" cx="120" cy="78" r="3" />
      <rect className="i-accent" x="108" y="110" width="24" height="24" rx="7" />
      <Spark x={66} y={40} />
      <Dot x={186} y={116} c="i-primary" />
    </Stage>
  ),
  /** Equipe e usuários. */
  team: (
    <Stage>
      <path className="i-none s-line" strokeWidth={2} strokeDasharray="4 5" d="M88 114q32 18 64 0" />
      <Avatar cx={76} cy={88} r={18} />
      <Avatar cx={164} cy={88} r={18} c="i-deep" />
      <circle className="i-bg" cx="120" cy="74" r="30" />
      <Avatar cx={120} cy={74} r={26} c="i-primary" />
      <Spark x={64} y={46} />
      <Dot x={182} y={50} c="i-primary" />
    </Stage>
  ),
  /** Sessões e dispositivos conectados. */
  devices: (
    <Stage>
      <rect className="i-deep" x="60" y="44" width="94" height="62" rx="6" />
      <rect className="i-paper" x="66" y="50" width="82" height="50" rx="3" />
      <Lines x={74} y={58} widths={[40, 56, 32]} gap={10} />
      <path className="i-primary" d="M52 108h110l-6 10H58Z" />
      <rect className="i-primary" x="150" y="64" width="34" height="62" rx="7" />
      <rect className="i-paper" x="154" y="70" width="26" height="48" rx="3" />
      <Lines x={158} y={78} widths={[18, 12, 16]} gap={8} />
      <Spark x={62} y={32} s={4} />
      <Dot x={190} y={50} c="i-primary" />
    </Stage>
  ),
  /** Cadastros, categorias e configurações. */
  settings: (
    <Stage>
      <Sheet x={64} y={40} w={112} h={88} r={10} />
      {[
        [60, 100, 'i-primary'],
        [84, 140, 'i-accent'],
        [108, 116, 'i-deep'],
      ].map(([y, x, c]) => (
        <g key={y as number}>
          <rect className="i-line" x="78" y={(y as number) - 2} width="84" height="4" rx="2" />
          <circle className={c as string} cx={x as number} cy={y as number} r="7" />
          <circle className="i-paper" cx={x as number} cy={y as number} r="2.5" />
        </g>
      ))}
      <circle className="i-none s-deep" cx="176" cy="44" r="15" strokeWidth={6} strokeDasharray="5 4.4" />
      <circle className="i-deep" cx="176" cy="44" r="12" />
      <circle className="i-paper" cx="176" cy="44" r="5" />
      <Spark x={58} y={110} s={4} />
    </Stage>
  ),
  /** Portal do cliente. */
  portal: (
    <Stage>
      <Sheet x={56} y={36} w={128} h={94} r={10} />
      <path className="i-line" d="M56 46a10 10 0 0 1 10-10h108a10 10 0 0 1 10 10v8H56Z" />
      <circle className="i-deep" cx="68" cy="45" r="2.5" />
      <circle className="i-accent" cx="77" cy="45" r="2.5" />
      <circle className="i-primary" cx="86" cy="45" r="2.5" />
      <Avatar cx={84} cy={80} r={14} />
      <Lines x={106} y={74} widths={[50, 38]} />
      <rect className="i-bg" x="68" y="102" width="46" height="18" rx="4" />
      <rect className="i-bg" x="120" y="102" width="40" height="18" rx="4" />
      <path className="i-primary" d="M178 94l16 6v12c0 12-8 19-16 23-8-4-16-11-16-23v-12Z" />
      <Check x={178.5} y={113} s={0.6} w={2.6} />
    </Stage>
  ),
  /** Planos e assinatura. */
  plans: (
    <Stage>
      <rect className="i-paper s-line" x="54" y="54" width="42" height="64" rx="8" strokeWidth={1.5} />
      <Lines x={62} y={66} widths={[24, 18, 22]} />
      <rect className="i-paper s-line" x="144" y="54" width="42" height="64" rx="8" strokeWidth={1.5} />
      <Lines x={152} y={66} widths={[24, 18, 22]} />
      <rect className="i-primary" x="92" y="36" width="56" height="92" rx="10" />
      <path
        className="i-white"
        d="M120 50l3.5 7.1 7.8 1.1-5.7 5.5 1.3 7.8-6.9-3.7-6.9 3.7 1.3-7.8-5.7-5.5 7.8-1.1Z"
      />
      <rect className="i-white" x="104" y="84" width="32" height="5" rx="2.5" opacity="0.9" />
      <rect className="i-white" x="108" y="95" width="24" height="5" rx="2.5" opacity="0.7" />
      <rect className="i-accent" x="104" y="108" width="32" height="10" rx="5" />
      <Spark x={60} y={40} s={4} />
      <Spark x={184} y={40} />
    </Stage>
  ),
  /** Cupons. */
  coupon: (
    <Stage>
      <path
        className="i-primary"
        d="M62 58a8 8 0 0 1 8-8h100a8 8 0 0 1 8 8v12a10 10 0 0 0 0 20v12a8 8 0 0 1-8 8H70a8 8 0 0 1-8-8V90a10 10 0 0 0 0-20Z"
      />
      <path className="i-none s-accent" strokeWidth={2} strokeDasharray="4 5" d="M138 56v48" />
      <path className="i-none s-white" strokeWidth={3.5} d="M114 66l-22 28" />
      <circle className="i-white" cx="96" cy="70" r="4.5" />
      <circle className="i-white" cx="110" cy="90" r="4.5" />
      <rect className="i-white" x="148" y="72" width="20" height="4" rx="2" opacity="0.85" />
      <rect className="i-white" x="148" y="82" width="14" height="4" rx="2" opacity="0.6" />
      <Spark x={64} y={36} />
      <Dot x={186} y={120} c="i-primary" />
    </Stage>
  ),
  /** Exportações e downloads. */
  export: (
    <Stage>
      <Sheet x={70} y={36} w={84} h={96} />
      <rect className="i-primary" x="78" y="46" width="68" height="10" rx="2" />
      {[62, 74, 86, 98].flatMap((y) =>
        [78, 102, 126].map((x) => (
          <rect key={`${x}-${y}`} className="i-bg" x={x} y={y} width="20" height="8" rx="2" />
        )),
      )}
      <circle className="i-deep" cx="160" cy="108" r="20" />
      <path className="i-none s-white" strokeWidth={3.5} d="M160 98v20M152 110l8 8 8-8" />
      <Spark x={60} y={56} />
      <Dot x={184} y={48} c="i-primary" />
    </Stage>
  ),
  /** Suporte e ajuda. */
  support: (
    <Stage>
      <path className="i-none s-deep" strokeWidth={8} d="M84 94V84a36 36 0 0 1 72 0v10" />
      <rect className="i-primary" x="72" y="84" width="22" height="34" rx="9" />
      <rect className="i-primary" x="146" y="84" width="22" height="34" rx="9" />
      <path className="i-none s-deep" strokeWidth={4} d="M157 116q0 16-22 16h-5" />
      <rect className="i-deep" x="114" y="126" width="18" height="10" rx="5" />
      <path
        className="i-accent"
        d="M150 30a8 8 0 0 1 8-8h28a8 8 0 0 1 8 8v16a8 8 0 0 1-8 8h-14l-10 9v-9h-4a8 8 0 0 1-8-8Z"
      />
      <path className="i-none s-ink" strokeWidth={3} d="M167 33a5 5 0 1 1 7 4.5c-1.4.7-2 1.7-2 3.2" />
      <circle className="i-ink" cx="172" cy="46" r="1.8" />
      <Spark x={60} y={52} />
      <Dot x={58} y={112} c="i-primary" />
    </Stage>
  ),
  /** Vídeos e tutoriais. */
  videos: (
    <Stage>
      <rect className="i-deep" x="56" y="36" width="128" height="80" rx="10" />
      <rect className="i-primary" x="64" y="44" width="112" height="64" rx="6" />
      <circle className="i-paper" cx="120" cy="76" r="16" />
      <path className="i-deep" d="M115 68v16l13-8Z" />
      <rect className="i-line" x="64" y="124" width="112" height="5" rx="2.5" />
      <rect className="i-accent" x="64" y="124" width="52" height="5" rx="2.5" />
      <circle className="i-accent" cx="116" cy="126.5" r="5" />
      <Spark x={194} y={56} s={4} />
      <Dot x={48} y={52} c="i-primary" />
    </Stage>
  ),
} satisfies Record<string, ReactNode>;

export type IllustrationName = keyof typeof ILLUSTRATIONS | 'inbox';

/** Desenho em SVG da ilustração. Decorativo: sem nome acessível. */
export function IllustrationArt({
  name,
  className,
  width,
  height,
}: {
  name: IllustrationName;
  className?: string;
  width?: number | string;
  height?: number | string;
}) {
  const scene = name === 'inbox' ? ILLUSTRATIONS.empty : (ILLUSTRATIONS[name] ?? ILLUSTRATIONS.empty);
  return (
    <svg
      viewBox="0 0 240 160"
      width={width}
      height={height}
      className={className ? `ill-art ${className}` : 'ill-art'}
      data-illustration={name}
      aria-hidden="true"
      focusable="false"
    >
      {scene}
    </svg>
  );
}
