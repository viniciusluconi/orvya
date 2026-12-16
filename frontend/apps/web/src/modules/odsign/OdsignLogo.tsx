import type { SVGAttributes } from 'react';
import { cn } from '@orvya/ui/lib/utils';

/**
 * Logotipo horizontal do ODSign (símbolo + "ODSign"), desenhado a partir do arquivo oficial (odsign-horizontal-cor.svg).
 * O símbolo vem no ultramar da marca (`text-odsign`, clareado no tema escuro) e o nome sai na cor do texto
 * (`currentColor`), para não sumir no tema escuro como o marinho do original. É decorativo (`aria-hidden`):
 * quem usa dá o nome ao lado ou num rótulo. O tamanho vem da altura pelo `className` (a largura segue a proporção).
 * `mono` pinta o símbolo também na cor do texto (logotipo monocromático, na cor que o `className` der).
 * A caixa vai de -8 a 108 (16/12/2026; antes, de 0 a 108): o centro do símbolo (y = 50) fica no centro da caixa, e o
 * `items-center` de quem usa alinha o logotipo pelo meio do símbolo, não pelo rabo do "g"; o símbolo ocupa 100/116 da
 * altura.
 */
export function OdsignLogo({ className, mono, ...props }: SVGAttributes<SVGSVGElement> & { mono?: boolean }) {
  return (
    <svg
      viewBox="0 -8 495.04 116"
      aria-hidden="true"
      focusable="false"
      {...props}
      data-slot="odsign-logo"
      className={cn('inline-block h-4 w-auto shrink-0', className)}
    >
      <path
        className={cn('fill-current', !mono && 'text-odsign')}
        d="M0 0H50A50 50 0 0 1 100 50A50 50 0 0 1 50 100A50 50 0 0 1 0 50ZM25 50A25 25 0 1 0 75 50A25 25 0 1 0 25 50Z"
      />
      <path
        fill="currentColor"
        d="M137.5 46.93C137.5 69.32 154.43 86.79 176.82 86.79C199.21 86.79 216.14 69.32 216.14 46.93C216.14 25.18 199.21 8.14 176.82 8.14C154.43 8.14 137.5 25.18 137.5 46.93ZM151.75 46.93C151.75 31.93 162.89 20.79 176.82 20.79C190.75 20.79 201.89 31.93 201.89 46.93C201.89 62.57 190.75 74.14 176.82 74.14C162.89 74.14 151.75 62.57 151.75 46.93ZM225.46 85.5H251.39C274.86 85.5 290.18 71.36 290.18 47.36C290.18 23.36 274.86 9.43 251.39 9.43H225.46ZM239.29 73.61V21.32H250.64C265.86 21.32 275.93 30.43 275.93 47.36C275.93 64.5 266.07 73.61 250.64 73.61ZM296.18 76.39C296.18 76.39 305.5 86.79 322.43 86.79C338.29 86.79 347.5 76.61 347.5 64.5C347.5 40.18 311.71 43.5 311.71 30C311.71 24.64 316.75 20.89 323.18 20.89C332.71 20.89 340 27.54 340 27.54L346 16.29C346 16.29 338.29 8.14 323.29 8.14C308.71 8.14 297.79 17.57 297.79 30.21C297.79 53.57 333.68 51.21 333.68 64.82C333.68 71.04 328.43 74.04 322.64 74.04C311.93 74.04 303.68 66 303.68 66ZM356.71 85.5H370.32V30.86H356.71ZM388.75 92.89 384.68 103.29C389.93 106.07 397.21 108 404.07 108C418.32 108 432.89 100.93 432.89 82.18V30.86H420.14V35.04C420.14 35.89 420.25 36.54 420.25 36.54H419.93C419.93 36.54 415.64 29.57 403.75 29.57C388 29.57 379.54 41.79 379.54 56.79C379.54 71.79 388.43 84.43 404.07 84.43C411.36 84.43 416.07 81.86 419.29 77.04H419.5C419.5 77.04 419.29 78.64 419.29 79.93V83.14C419.29 92.89 412.21 96.43 403.86 96.43C395.61 96.43 388.75 92.89 388.75 92.89ZM406.96 72.96C398.18 72.96 393.25 65.89 393.25 56.36C393.25 47.14 397.86 41.14 406.11 41.14C413.5 41.14 419.61 44.46 419.61 56.89C419.61 69.21 413.5 72.96 406.96 72.96ZM443.61 85.5H457.21V60.43C457.21 57.86 457.43 55.39 458.18 53.14C460.21 46.61 465.57 42 472.86 42C479.82 42 481.54 46.5 481.54 53.14V85.5H495.04V50.36C495.04 35.89 488.18 29.57 476.07 29.57C465.04 29.57 459.04 36.32 456.68 40.93H456.46C456.46 40.93 456.68 39.21 456.68 37.18V30.86H443.61ZM356.71 10.5H364.21A7.5 7.5 0 0 1 371.71 18A7.5 7.5 0 0 1 364.21 25.5A7.5 7.5 0 0 1 356.71 18Z"
      />
    </svg>
  );
}
