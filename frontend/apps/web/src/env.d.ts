/// <reference types="vite/client" />

/** Variáveis lidas no build. Ver `lib/siteLinks.ts`. */
interface ImportMetaEnv {
  /** Domínio do site público e da central de ajuda (padrão https://orvya.net). */
  readonly VITE_SITE_ORIGIN?: string;
}
