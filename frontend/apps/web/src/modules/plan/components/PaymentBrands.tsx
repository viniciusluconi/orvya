import type { ReactNode, SVGProps } from 'react';
import { cn } from '@orvya/ui/lib/utils';
import { CARD_BRAND_LABEL, CARD_BRANDS, type CardBrand } from '../card';

/*
 * Marcas de pagamento do checkout, desenhadas aqui em SVG para não depender de imagens externas: símbolo do Pix (no
 * verde oficial), código de barras do boleto (na cor do texto, como os ícones do app) e as bandeiras aceitas.
 * As cores das marcas são as das próprias marcas e não mudam com o tema.
 */

/**
 * Cores oficiais das marcas de terceiros (Pix e bandeiras de cartão). Ficam fora da paleta Orvya de propósito, como o
 * botão do Google: são marcas registradas e não seguem o tema. Nenhuma tela do Orvya deve reutilizá-las.
 */
const BRAND_COLOR = {
  pix: 'var(--identity-partner-pix)',
  visa: 'var(--identity-partner-visa)',
  mastercardRed: 'var(--identity-partner-mastercard-red)',
  mastercardYellow: 'var(--identity-partner-mastercard-yellow)',
  mastercardOverlap: 'var(--identity-partner-mastercard-overlap)',
  eloYellow: 'var(--identity-partner-elo-yellow)',
  eloRed: 'var(--identity-partner-elo-red)',
  eloBlue: 'var(--identity-partner-elo-blue)',
  eloText: 'var(--identity-partner-elo-text)',
  amex: 'var(--identity-partner-amex)',
  hipercard: 'var(--identity-partner-hipercard)',
  diners: 'var(--identity-partner-diners)',
  inverse: 'var(--identity-primary-foreground)',
} as const;

type GlyphProps = Omit<SVGProps<SVGSVGElement>, 'children'>;

function PaymentGlyph({ className, children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <span className={cn('app-icon size-5', className)}>
      <svg viewBox="0 0 24 24" aria-hidden focusable="false" {...props}>
        {children}
      </svg>
    </span>
  );
}

/** Símbolo do Pix (Banco Central do Brasil). */
export function PixLogo({ className, ...rest }: GlyphProps) {
  return (
    <PaymentGlyph className={className} {...rest}>
      <path
        fill={BRAND_COLOR.pix}
        d="M5.283 18.36a3.505 3.505 0 0 0 2.493-1.032l3.6-3.6a.684.684 0 0 1 .946 0l3.613 3.613a3.504 3.504 0 0 0 2.493 1.032h.71l-4.56 4.56a3.647 3.647 0 0 1-5.156 0L4.85 18.36ZM18.428 5.627a3.505 3.505 0 0 0-2.493 1.032l-3.613 3.614a.67.67 0 0 1-.946 0l-3.6-3.6A3.505 3.505 0 0 0 5.283 5.64h-.434l4.573-4.572a3.646 3.646 0 0 1 5.156 0l4.559 4.559ZM1.068 9.422 3.79 6.699h1.492a2.483 2.483 0 0 1 1.744.722l3.6 3.6a1.73 1.73 0 0 0 2.443 0l3.614-3.613a2.482 2.482 0 0 1 1.744-.723h1.767l2.737 2.737a3.646 3.646 0 0 1 0 5.156l-2.736 2.736h-1.768a2.482 2.482 0 0 1-1.744-.722l-3.613-3.613a1.77 1.77 0 0 0-2.444 0l-3.6 3.6a2.483 2.483 0 0 1-1.744.722H3.791l-2.723-2.723a3.646 3.646 0 0 1 0-5.156"
      />
    </PaymentGlyph>
  );
}

/** Código de barras do boleto, na cor do texto ao lado. */
export function BoletoGlyph({ className, ...rest }: GlyphProps) {
  const bars: [number, number][] = [
    [2, 2],
    [5, 1],
    [7, 2.5],
    [10.5, 1],
    [12.5, 1.5],
    [15, 1],
    [17, 2.5],
    [20.5, 1.5],
  ];
  return (
    <PaymentGlyph className={className} {...rest}>
      {bars.map(([x, width]) => (
        <rect key={x} x={x} y={5} width={width} height={14} rx={0.4} fill="currentColor" />
      ))}
    </PaymentGlyph>
  );
}

const brandText = { fontFamily: 'var(--font-sans)', fontWeight: 500 } as const;

/** Bandeiras em 40×26, sobre fundo branco (como no plástico), legíveis nos dois temas. */
const BRAND_ART: Record<CardBrand, ReactNode> = {
  VISA: (
    <text
      x="20"
      y="17.4"
      textAnchor="middle"
      fontSize="11.5"
      fontStyle="italic"
      fill={BRAND_COLOR.visa}
      textLength="27"
      lengthAdjust="spacingAndGlyphs"
      style={brandText}
    >
      VISA
    </text>
  ),
  MASTERCARD: (
    <>
      <circle cx="16.5" cy="13" r="7" fill={BRAND_COLOR.mastercardRed} />
      <circle cx="23.5" cy="13" r="7" fill={BRAND_COLOR.mastercardYellow} />
      <path d="M20 6.938a7 7 0 0 1 0 12.124a7 7 0 0 1 0-12.124Z" fill={BRAND_COLOR.mastercardOverlap} />
    </>
  ),
  ELO: (
    <>
      <path
        d="M7.23 10.36A4.6 4.6 0 0 1 14.77 10.36"
        fill="none"
        stroke={BRAND_COLOR.eloYellow}
        strokeWidth="2.4"
      />
      <path
        d="M14.77 15.64A4.6 4.6 0 0 1 7.23 15.64"
        fill="none"
        stroke={BRAND_COLOR.eloRed}
        strokeWidth="2.4"
      />
      <path
        d="M6.56 14.19A4.6 4.6 0 0 1 6.56 11.81"
        fill="none"
        stroke={BRAND_COLOR.eloBlue}
        strokeWidth="2.4"
      />
      <text x="26" y="17" textAnchor="middle" fontSize="11" fill={BRAND_COLOR.eloText} style={brandText}>
        elo
      </text>
    </>
  ),
  AMEX: (
    <>
      <rect x="7" y="4" width="26" height="18" rx="2" fill={BRAND_COLOR.amex} />
      <text
        x="20"
        y="15.6"
        textAnchor="middle"
        fontSize="7.4"
        fill={BRAND_COLOR.inverse}
        textLength="20"
        lengthAdjust="spacingAndGlyphs"
        style={brandText}
      >
        AMEX
      </text>
    </>
  ),
  HIPERCARD: (
    <>
      <rect x="3" y="5" width="34" height="16" rx="2" fill={BRAND_COLOR.hipercard} />
      <text
        x="20"
        y="15.4"
        textAnchor="middle"
        fontSize="6.6"
        fontStyle="italic"
        fill={BRAND_COLOR.inverse}
        textLength="27"
        lengthAdjust="spacingAndGlyphs"
        style={brandText}
      >
        Hipercard
      </text>
    </>
  ),
  DINERS: (
    <>
      <circle cx="20" cy="13" r="8.2" fill={BRAND_COLOR.diners} />
      <circle cx="20" cy="13" r="6.2" fill={BRAND_COLOR.inverse} />
      <path d="M18.9 8.3a4.8 4.8 0 0 0 0 9.4Zm2.2 0v9.4a4.8 4.8 0 0 0 0-9.4Z" fill={BRAND_COLOR.diners} />
    </>
  ),
};

export function CardBrandLogo({ brand, className }: { brand: CardBrand; className?: string }) {
  return (
    <svg
      viewBox="0 0 40 26"
      aria-hidden
      focusable="false"
      className={cn('h-[26px] w-10 shrink-0', className)}
    >
      {BRAND_ART[brand]}
    </svg>
  );
}

/**
 * Bandeiras aceitas. Com o número digitado, a bandeira reconhecida fica em destaque e as demais esmaecem; o nome dela
 * também é anunciado aos leitores de tela.
 */
export function CardBrandRow({ active, className }: { active?: CardBrand | null; className?: string }) {
  return (
    <div className={className}>
      <ul aria-label="Bandeiras aceitas" className="m-0 flex list-none flex-wrap gap-2 p-0">
        {CARD_BRANDS.map((brand) => (
          <li
            key={brand}
            title={CARD_BRAND_LABEL[brand]}
            aria-label={CARD_BRAND_LABEL[brand]}
            className={cn(
              'flex h-8 w-12 items-center justify-center rounded-md border bg-white transition-opacity motion-reduce:transition-none',
              active && active !== brand && 'opacity-35 grayscale',
              active === brand && 'border-primary ring-1 ring-primary',
            )}
          >
            <CardBrandLogo brand={brand} />
          </li>
        ))}
      </ul>
      <span className="sr-only" aria-live="polite">
        {active ? `Bandeira reconhecida: ${CARD_BRAND_LABEL[active]}.` : ''}
      </span>
    </div>
  );
}
