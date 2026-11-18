import { fetchCommunicationPage, MAX_RESULTS, PAGE_SIZE, type DjenCommunication } from './engine/server/cnj/djen';

/**
 * Busca pública "Veja seus processos pela OAB": só conta, no DJEN (Comunica PJe, dados públicos), as publicações de
 * uma OAB num período e os processos distintos delas. Sem nomes de partes e sem complementos de tribunal (que gastam
 * cota e podem pedir CAPTCHA). Na fila de baixa prioridade do limitador único do DJEN, para não atrasar a captura dos
 * escritórios; lê no máximo `maxPages` páginas de 100 (acima disso, os processos são um piso).
 */
export type OabPreviewInput = { oabNumber: string; uf: string; since: string; until: string; maxPages: number };
export type OabPreviewResult = { publications: number; matters: number; complete: boolean; pagesRead: number };

type Page = { count: number; items: { processNumber: string; active: boolean }[] };
type FetchPage = (page: number) => Promise<Page>;

const projection = {
  name: 'oab-preview',
  map: (item: DjenCommunication) => ({ processNumber: item.processNumber, active: item.active && !item.canceled }),
};

export async function oabPreview(input: OabPreviewInput, fetchPage?: FetchPage): Promise<OabPreviewResult> {
  const read: FetchPage =
    fetchPage ??
    ((page) =>
      fetchCommunicationPage(
        { numeroOab: input.oabNumber, ufOab: input.uf, dataDisponibilizacaoInicio: input.since, dataDisponibilizacaoFim: input.until },
        page,
        PAGE_SIZE,
        { priority: 'LOW', waitPause: true },
        projection,
      ));
  const first = await read(1);
  const total = Math.min(first.count, MAX_RESULTS);
  const processes = new Set<string>();
  let publications = 0;
  const add = (items: Page['items']) => {
    for (const item of items) {
      if (!item.active) continue;
      publications += 1;
      if (item.processNumber) processes.add(item.processNumber);
    }
  };
  add(first.items);
  const lastPage = Math.min(Math.ceil(total / PAGE_SIZE), Math.max(1, input.maxPages));
  for (let page = 2; page <= lastPage; page += 1) add((await read(page)).items);
  const complete = lastPage * PAGE_SIZE >= total;
  // Sem ler tudo, a contagem de publicações vem do total informado pelo DJEN (o que foi lido é só a amostra).
  return { publications: complete ? publications : first.count, matters: processes.size, complete, pagesRead: lastPage };
}
