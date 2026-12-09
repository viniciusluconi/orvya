import { useId, type ReactNode } from 'react';

/** Marca de concluído das imagens: o círculo cheio com o check branco. */
function Check({ cx, cy, className }: { cx: number; cy: number; className: string }) {
  return (
    <>
      <circle cx={cx} cy={cy} r="3.8" className={className} />
      <path
        d={`M${cx - 1.7} ${cy}l1.15 1.15 2.3-2.5`}
        fill="none"
        className="stroke-card"
        strokeWidth="1.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  );
}

/**
 * Moldura das imagens dos cards do fim do menu (5:2, 320 × 128), no estilo das imagens de novidades do Chatwoot: fundo
 * cinza quadriculado, etiqueta escura, título em duas linhas, subtítulo, a marca embaixo e um pedaço de tela à direita
 * (`children`). Cores do tema e a fonte do app; decorativa (o card já tem o texto e a ação).
 */
function CardArt({
  tag,
  tagWidth,
  lines,
  subtitle,
  children,
}: {
  tag: string;
  tagWidth: number;
  lines: [string, string];
  subtitle: string;
  children: ReactNode;
}) {
  const grid = `card-art-${useId().replace(/[^\w-]/g, '')}`;
  return (
    <svg
      viewBox="0 0 320 128"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden
      focusable="false"
      className="block size-full"
    >
      <defs>
        <pattern id={grid} width="16" height="16" patternUnits="userSpaceOnUse">
          <path d="M16 0H0V16" fill="none" className="stroke-border" strokeWidth="0.6" />
        </pattern>
      </defs>
      <rect width="320" height="128" className="fill-muted" />
      <rect width="320" height="128" fill={`url(#${grid})`} opacity="0.8" />
      <rect x="16" y="12" width={tagWidth} height="14" rx="4" className="fill-foreground" />
      <text
        x={16 + tagWidth / 2}
        y="21.6"
        textAnchor="middle"
        fontSize="7"
        fontWeight="600"
        letterSpacing="0.6"
        className="fill-card"
      >
        {tag}
      </text>
      <text x="16" y="46" fontSize="16" fontWeight="600" letterSpacing="-0.3" className="fill-foreground">
        {lines[0]}
      </text>
      <text x="16" y="64" fontSize="16" fontWeight="600" letterSpacing="-0.3" className="fill-foreground">
        {lines[1]}
      </text>
      <text x="16" y="80" fontSize="8.2" className="fill-muted-foreground">
        {subtitle}
      </text>
      <text x="16" y="113" fontSize="9.5" fontWeight="700" letterSpacing="-0.2" className="fill-primary">
        Orvya
      </text>
      {children}
    </svg>
  );
}

/** Imagem do card do teste grátis: "Escolha o plano do seu escritório", com um card de plano e o "Contratar". */
export function TrialArt() {
  return (
    <CardArt
      tag="TESTE GRÁTIS"
      tagWidth={64}
      lines={['Escolha o plano', 'do seu escritório']}
      subtitle="Siga com tudo o que já organizou."
    >
      <rect x="198" y="12" width="106" height="104" rx="8" className="fill-card stroke-border" />
      <rect x="208" y="20" width="46" height="11" rx="5.5" className="fill-primary" opacity="0.12" />
      <text x="231" y="27.8" textAnchor="middle" fontSize="6.4" fontWeight="600" className="fill-primary">
        Escritório
      </text>
      <rect x="208" y="36" width="52" height="7" rx="2" className="fill-foreground" />
      <rect x="263" y="38.5" width="16" height="4.5" rx="1.5" className="fill-border" />
      {[64, 52, 58].map((width, i) => (
        <g key={width}>
          <Check cx={212} cy={52 + i * 11} className="fill-primary" />
          <rect x="220" y={50 + i * 11} width={width} height="4" rx="2" className="fill-border" />
        </g>
      ))}
      <rect x="208" y="86" width="86" height="18" rx="5" className="fill-primary" />
      <text x="251" y="97.6" textAnchor="middle" fontSize="7.4" fontWeight="600" className="fill-card">
        Contratar
      </text>
    </CardArt>
  );
}

/** Imagem do card da OAB: "Seus processos pela OAB", com a busca pela OAB e os processos chegando. */
export function OabArt() {
  return (
    <CardArt
      tag="PROCESSOS"
      tagWidth={54}
      lines={['Seus processos', 'pela OAB']}
      subtitle="Buscamos nos tribunais e no DJEN."
    >
      <rect x="198" y="12" width="106" height="104" rx="8" className="fill-card stroke-border" />
      <rect
        x="207"
        y="20"
        width="88"
        height="17"
        rx="5"
        className="fill-card stroke-primary"
        strokeWidth="1"
      />
      <circle cx="215.5" cy="28.5" r="2.8" fill="none" className="stroke-muted-foreground" strokeWidth="1" />
      <path
        d="M217.6 30.6l1.9 1.9"
        className="stroke-muted-foreground"
        strokeWidth="1"
        strokeLinecap="round"
      />
      <text x="223.5" y="31.3" fontSize="7.1" fontWeight="500" className="fill-foreground">
        OAB 000000/UF
      </text>
      {[
        [50, 36],
        [44, 40],
        [48, 30],
      ].map(([title, line], i) => {
        const y = 45 + i * 20;
        const loading = i === 2;
        return (
          <g key={y}>
            <rect
              x="207"
              y={y}
              width="14"
              height="15"
              rx="3"
              className="fill-primary"
              opacity={loading ? 0.08 : 0.14}
            />
            <rect
              x="210"
              y={y + 4.5}
              width="8"
              height="1.5"
              rx="0.75"
              className="fill-primary"
              opacity="0.7"
            />
            <rect x="210" y={y + 8} width="6" height="1.5" rx="0.75" className="fill-primary" opacity="0.7" />
            <rect
              x="226"
              y={y + 1.5}
              width={title}
              height="4.2"
              rx="2"
              className="fill-foreground"
              opacity={loading ? 0.35 : 0.85}
            />
            <rect x="226" y={y + 8.5} width={line} height="3.3" rx="1.65" className="fill-border" />
            {loading ? (
              <>
                <circle
                  cx="289"
                  cy={y + 7.5}
                  r="3.4"
                  fill="none"
                  className="stroke-border"
                  strokeWidth="1.2"
                />
                <path
                  d={`M289 ${y + 4.1}a3.4 3.4 0 0 1 3.4 3.4`}
                  fill="none"
                  className="stroke-primary"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
              </>
            ) : (
              <Check cx={289} cy={y + 7.5} className="fill-success" />
            )}
          </g>
        );
      })}
    </CardArt>
  );
}

/** Imagem do card do celular: "Deixe seu celular", com o campo preenchido e o "Salvar celular". */
export function PhoneArt() {
  return (
    <CardArt
      tag="SUA CONTA"
      tagWidth={56}
      lines={['Deixe seu', 'celular']}
      subtitle="Para falar com você sobre a conta."
    >
      <rect x="198" y="12" width="106" height="104" rx="8" className="fill-card stroke-border" />
      <text x="208" y="33" fontSize="6.8" fontWeight="500" className="fill-muted-foreground">
        Celular com DDD
      </text>
      <rect
        x="207"
        y="38"
        width="88"
        height="17"
        rx="5"
        className="fill-card stroke-primary"
        strokeWidth="1"
      />
      <text x="214" y="49.3" fontSize="7.4" fontWeight="500" className="fill-foreground">
        (00) 00000-0000
      </text>
      <rect x="291" y="43" width="1" height="7" rx="0.5" className="fill-primary" />
      <Check cx={212} cy={67} className="fill-success" />
      <rect x="220" y="65" width="60" height="4" rx="2" className="fill-border" />
      <rect x="208" y="86" width="86" height="18" rx="5" className="fill-primary" />
      <text x="251" y="97.6" textAnchor="middle" fontSize="7.4" fontWeight="600" className="fill-card">
        Salvar celular
      </text>
    </CardArt>
  );
}
