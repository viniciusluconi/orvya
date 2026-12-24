import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

type Doc = { key: string; name: string } & (
  { source: 'upload'; file: File } | { source: 'document' | 'odsign'; id: string }
);

/** A mesma regra do ODSign: só a assinatura digital feita conta, e não o campo ainda por assinar. */
const SIGNATURE = /\/ByteRange\s*\[\s*\d+\s+\d+\s+\d+\s+\d+/;

async function digitallySigned(doc: Doc): Promise<boolean> {
  if (doc.source === 'upload') {
    const text = new TextDecoder('latin1').decode(await doc.file.arrayBuffer());
    return text.startsWith('%PDF-') && SIGNATURE.test(text);
  }
  if (doc.source === 'document')
    return (await api.get<{ digitallySigned: boolean }>(`/odsign/documents/${doc.id}/signature`))
      .digitallySigned;
  // O original de outro envelope é o PDF que o ODSign já preparou para assinar: não é conferido aqui.
  return false;
}

/** Chaves dos PDFs que já têm assinatura digital. Só orienta: o arquivo que não dá para conferir fica sem o aviso. */
export function useSignedDocs(docs: Doc[]): Set<string> {
  const [signed, setSigned] = useState<Set<string>>(() => new Set());
  const checked = useRef(new Set<string>());
  useEffect(() => {
    for (const doc of docs) {
      if (checked.current.has(doc.key) || !/\.pdf$/i.test(doc.name)) continue;
      checked.current.add(doc.key);
      digitallySigned(doc)
        .then((yes) => yes && setSigned((current) => new Set(current).add(doc.key)))
        .catch(() => undefined);
    }
  }, [docs]);
  return signed;
}
