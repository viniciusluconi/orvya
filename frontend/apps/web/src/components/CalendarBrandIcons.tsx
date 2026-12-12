import { useId } from 'react';

/**
 * Ícones das marcas de calendário (12/12/2026), desenhados em SVG a partir dos ícones oficiais, nas cores das marcas e
 * sem depender de arquivo externo. Usados em Meu perfil › Agenda. As cores são das marcas, não da identidade do Orvya:
 * por isso ficam fora dos tokens, liberadas na checagem de cores linha a linha.
 */
const BRAND = {
  appleRed: '#FF3B30', // lint-allow-hex
  appleInk: '#1C1C1E', // lint-allow-hex
  appleBorder: '#D1D1D6', // lint-allow-hex
  white: '#FFFFFF', // lint-allow-hex
  googleBlue: '#4285F4', // lint-allow-hex
  googleBlueDark: '#1967D2', // lint-allow-hex
  googleYellow: '#FBBC04', // lint-allow-hex
  googleGreen: '#34A853', // lint-allow-hex
  googleGreenDark: '#188038', // lint-allow-hex
  googleRed: '#EA4335', // lint-allow-hex
  outlookBack: '#0364B8', // lint-allow-hex
  outlookTop: '#0078D4', // lint-allow-hex
  outlookEnvelope: '#28A8EA', // lint-allow-hex
  outlookLight: '#50D9FF', // lint-allow-hex
  outlookFront: '#0F5AA8', // lint-allow-hex
};

const WEEKDAYS = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];

type BrandIconProps = { size?: number; className?: string };

/** Apple Calendar: o quadro branco com o dia da semana em vermelho e o dia do mês, com a data de hoje como no original. */
export function AppleCalendarIcon({ size = 18, className }: BrandIconProps) {
  const today = new Date();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect x="0.5" y="0.5" width="31" height="31" rx="7" fill={BRAND.white} stroke={BRAND.appleBorder} />
      <text
        x="16"
        y="10.5"
        textAnchor="middle"
        fontSize="7.5"
        fontWeight="600"
        fill={BRAND.appleRed}
        fontFamily="-apple-system, 'SF Pro Text', Inter, system-ui, sans-serif"
      >
        {WEEKDAYS[today.getDay()]}
      </text>
      <text
        x="16"
        y="26.5"
        textAnchor="middle"
        fontSize="16"
        fontWeight="400"
        fill={BRAND.appleInk}
        fontFamily="-apple-system, 'SF Pro Display', Inter, system-ui, sans-serif"
      >
        {today.getDate()}
      </text>
    </svg>
  );
}

/**
 * Google Calendar: o quadro branco com o "31" azul, as bordas nas cores do Google e o canto dobrado vermelho. O recorte
 * arredondado usa um id próprio por instância.
 */
export function GoogleCalendarIcon({ size = 18, className }: BrandIconProps) {
  const clip = `gcal-${useId().replace(/:/g, '')}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <defs>
        <clipPath id={clip}>
          <rect width="32" height="32" rx="4" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect width="32" height="32" fill={BRAND.white} />
        <rect x="7" width="25" height="7" fill={BRAND.googleBlue} />
        <rect width="7" height="25" fill={BRAND.googleBlueDark} />
        <rect x="25" y="7" width="7" height="18" fill={BRAND.googleYellow} />
        <rect y="25" width="25" height="7" fill={BRAND.googleGreen} />
        <rect y="25" width="7" height="7" fill={BRAND.googleGreenDark} />
        <path d="M25 25h7l-7 7z" fill={BRAND.googleRed} />
      </g>
      <text
        x="16"
        y="20.5"
        textAnchor="middle"
        fontSize="11"
        fontWeight="700"
        fill={BRAND.googleBlue}
        fontFamily="'Google Sans', Roboto, Inter, system-ui, sans-serif"
      >
        31
      </text>
    </svg>
  );
}

/** Outlook: o quadro azul-escuro com o "O" branco à frente do envelope azul, nas cores da Microsoft. */
export function OutlookIcon({ size = 18, className }: BrandIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect x="9" y="3" width="21" height="26" rx="2.5" fill={BRAND.outlookBack} />
      <rect x="9" y="3" width="21" height="9" rx="2.5" fill={BRAND.outlookTop} />
      <path
        d="M9 13.5 19.5 20 30 13.5V26.5A2.5 2.5 0 0 1 27.5 29H11.5A2.5 2.5 0 0 1 9 26.5Z"
        fill={BRAND.outlookEnvelope}
      />
      <path
        d="M9 26.5 19.5 20 30 26.5A2.5 2.5 0 0 1 27.5 29H11.5A2.5 2.5 0 0 1 9 26.5Z"
        fill={BRAND.outlookLight}
        opacity="0.55"
      />
      <rect x="2" y="8" width="16" height="16" rx="2.5" fill={BRAND.outlookFront} />
      <ellipse cx="10" cy="16" rx="3.6" ry="4.4" fill="none" stroke={BRAND.white} strokeWidth="2.2" />
    </svg>
  );
}
