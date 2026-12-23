/** Endereço do Orvya. Só muda em desenvolvimento e nos testes de tela, por EXPO_PUBLIC_ORVYA_URL. */
export const ORVYA_URL = (process.env.EXPO_PUBLIC_ORVYA_URL || 'https://app.orvya.net').replace(/\/+$/, '');

export const API_URL = `${ORVYA_URL}/api/v1`;

/** Páginas públicas do site, abertas no navegador do sistema. */
export const SITE_LINKS = {
  terms: 'https://orvya.net/termos',
  privacy: 'https://orvya.net/privacidade',
  help: 'https://orvya.net/ajuda',
} as const;
