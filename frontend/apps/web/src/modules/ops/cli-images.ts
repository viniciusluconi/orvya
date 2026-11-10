export interface CliImage {
  source: string;
  label: string;
  remote: boolean;
}

/** URLs, links Markdown e caminhos impressos pelo Codex e por outros comandos. */
export function findCliImages(text: string): CliImage[] {
  const images = new Map<string, CliImage>();
  const add = (raw: string, explicitImage = false) => {
    let source = raw.replace(/^[<"'`]+|[>"'`,;]+$/g, '').replace(/[.:]+$/, '');
    if (!source || source.length > 4096 || /[\x00-\x1f\x7f]/.test(source)) return;
    if (/^https?:\/\//i.test(source)) {
      try {
        const url = new URL(source);
        if (url.username || url.password) return;
        if (!explicitImage && !/\.(png|jpe?g|webp|gif)$/i.test(url.pathname)) return;
        images.set(source, { source, remote: true, label: decodeURIComponent(url.pathname.split('/').pop() || 'Imagem vinculada') });
      } catch { /* URL incompleta durante a escrita do terminal. */ }
      return;
    }
    source = source.replace(/^sandbox:/, '');
    if (source.startsWith('file://')) {
      try {
        const url = new URL(source);
        if (url.hostname && url.hostname !== 'localhost') return;
        source = decodeURIComponent(url.pathname);
      } catch { return; }
    }
    if (!/\.(png|jpe?g|webp|gif)$/i.test(source) || source.includes('://') || source.startsWith('-')) return;
    images.set(source, { source, remote: false, label: source.split('/').pop() || 'Imagem gerada' });
  };
  const remaining = text.replace(/(!?)\[([^\]\r\n]*)\]\(\s*(?:<([^>\r\n]+)>|([^\r\n]+?))\s*\)/g, (...match: string[]) => {
    add(match[3] ?? match[4], match[1] === '!' || /imagem|image|screenshot/i.test(match[2]));
    return '';
  });
  for (const match of remaining.matchAll(/https?:\/\/[^\s<>"'`()\[\]{}]+|(?:sandbox:|file:\/\/)?(?:~\/|\.{0,2}\/)?[^\s<>"'`()\[\]{}]+\.(?:png|jpe?g|webp|gif)\b/gi)) {
    add(match[0]);
  }
  return [...images.values()];
}
