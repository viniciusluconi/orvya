import sanitizeHtml from 'sanitize-html';

// Sanitização de HTML rico do usuário (históricos, atendimentos, modelos, comentários) antes de persistir.
export function cleanHtml(html: string | null | undefined): string {
  return sanitizeHtml(html ?? '', {
    allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'span', 'mark', 'ul', 'ol', 'li', 'a', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'div'],
    allowedAttributes: { a: ['href', 'target', 'rel'], span: ['style'], mark: ['style', 'data-color'], p: ['style'], h2: ['style'], h1: ['style'], div: ['style'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'] },
    allowedStyles: { '*': { color: [/^#[0-9a-f]{3,8}$/i, /^rgb\(/i], 'background-color': [/^#[0-9a-f]{3,8}$/i, /^rgb\(/i], 'text-align': [/^(left|right|center|justify)$/] } },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: { a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }) },
  });
}

export const plainText = (html: string | null | undefined) => sanitizeHtml(html ?? '', { allowedTags: [], allowedAttributes: {} }).trim();
