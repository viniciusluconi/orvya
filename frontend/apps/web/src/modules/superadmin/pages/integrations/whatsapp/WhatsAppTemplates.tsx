import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge, Banner, Button, Checkbox, DescriptionList, EmptyState, Icon, Modal, SearchBox, Segmented, Table, Toolbar, useConfirm, useToast, type Column } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime, relative } from '@/lib/format';
import { useSaPerms } from '../../../ui';
import { WaPreview } from '../../support/wa';
import { QUALITY, TEMPLATE_TONE, type RecommendedTemplate, type TemplateCatalog, type WhatsAppTemplateRow } from './types';
import { WhatsAppTemplateDrawer, type TemplateDrawerMode } from './WhatsAppTemplateDrawer';

const KEY = ['sa', 'integrations', 'whatsapp', 'templates'];
type View = 'all' | 'approved' | 'pending' | 'rejected' | 'paused';
const GROUPS: Record<Exclude<View, 'all'>, string[]> = { approved: ['APPROVED'], pending: ['PENDING', 'IN_APPEAL'], rejected: ['REJECTED'], paused: ['PAUSED', 'DISABLED', 'LIMIT_EXCEEDED', 'LOCKED', 'ARCHIVED'] };

/**
 * Modelos de mensagem da conta, sincronizados com a Meta: filtro por situação, busca, prévia, editar, duplicar e
 * excluir. O Atendimento usa os de Utilidade e de Marketing aprovados (começar conversa, retomar depois de 24 h e as
 * campanhas). A Meta avisa pelo webhook quando aprova, recusa, pausa ou muda a categoria de um modelo.
 */
export function WhatsAppTemplates({ catalog, configured }: { catalog: TemplateCatalog; configured: boolean }) {
  const perms = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [view, setView] = useState<View>('all');
  const [q, setQ] = useState('');
  const [viewing, setViewing] = useState<WhatsAppTemplateRow | null>(null);
  const [editor, setEditor] = useState<{ mode: TemplateDrawerMode; source: WhatsAppTemplateRow | null } | null>(null);
  const [recommendedOpen, setRecommendedOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const ro = !perms.canWrite;
  const saved = (data: TemplateCatalog) => { qc.setQueryData(KEY, data); void qc.invalidateQueries({ queryKey: ['sa', 'integrations', 'overview'] }); };

  const sync = useMutation({
    mutationFn: () => api.post<TemplateCatalog & { synced: unknown }>('/superadmin/integrations/whatsapp/templates/sync'),
    onMutate: () => toast.loading('Trazendo os modelos da Meta…'),
    onSuccess: (data, _v, id) => { saved(data); toast.success('Modelos sincronizados com a Meta.', { id }); },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const recommended = useMutation({
    mutationFn: (names: string[]) => api.post<TemplateCatalog & { created: string[]; errors: string[] }>('/superadmin/integrations/whatsapp/templates/recommended', { names }),
    onMutate: () => toast.loading('Enviando os modelos para a análise da Meta…'),
    onSuccess: (data, _v, id) => {
      saved(data);
      setRecommendedOpen(false);
      if (data.errors.length) toast.error(`A Meta recusou: ${data.errors.join(' · ')}`, { id });
      else toast.success(data.created.length ? `Enviados para análise: ${data.created.join(', ')}. A Meta responde em minutos a algumas horas.` : 'Os modelos recomendados já existem.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const remove = useMutation({
    mutationFn: (t: WhatsAppTemplateRow) => api.del(`/superadmin/integrations/whatsapp/templates/${t.id}`),
    onMutate: () => toast.loading('Excluindo o modelo na Meta…'),
    onSuccess: (_r, t, id) => {
      qc.setQueryData<TemplateCatalog>(KEY, (old) => old && { ...old, templates: old.templates.filter((x) => x.id !== t.id) });
      void qc.invalidateQueries({ queryKey: ['sa', 'integrations'] });
      setViewing(null);
      toast.success('Modelo excluído.', { id });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  const askRemove = async (t: WhatsAppTemplateRow) => {
    const ok = await confirm({
      title: `Excluir ${t.name}?`,
      message: 'O modelo é excluído na Meta neste idioma e deixa de aparecer em Enviar modelo no Atendimento.',
      warning: t.status === 'APPROVED' ? 'A Meta não deixa criar outro modelo com o mesmo nome por 30 dias.' : undefined,
      confirmLabel: 'Excluir modelo',
      danger: true,
    });
    if (ok) remove.mutate(t);
  };

  const live = catalog.templates.filter((t) => t.status !== 'DELETED');
  const count = (k: Exclude<View, 'all'>) => live.filter((t) => GROUPS[k].includes(t.status)).length;
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return live.filter((t) => (view === 'all' || GROUPS[view].includes(t.status)) && (!term || t.name.includes(term) || t.preview.body.toLowerCase().includes(term)));
  }, [live, q, view]);
  const missing = catalog.recommended.filter((r) => !r.exists);
  const examples = Object.fromEntries(catalog.variables.map((v) => [v.key, v.example]));
  const fill = (text: string) => text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m, k: string) => examples[k] ?? m);
  // Recomendados por grupo, na ordem do servidor (atendimento, conta e cobrança, marketing, campanhas).
  const groups: { key: string; label: string; items: RecommendedTemplate[] }[] = [];
  for (const r of missing) {
    const key = r.group ?? 'support';
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, label: r.groupLabel ?? 'Atendimento (a equipe envia)', items: [] };
      groups.push(g);
    }
    g.items.push(r);
  }
  const toggle = (name: string, on: boolean) => setPicked((p) => (on ? [...new Set([...p, name])] : p.filter((n) => n !== name)));

  const columns: Column<WhatsAppTemplateRow>[] = [
    {
      key: 'name', header: 'Modelo',
      render: (t) => (
        <button type="button" onClick={() => setViewing(t)} className="flex w-full min-w-0 items-center gap-3 text-left">
          <Icon name={t.category === 'AUTHENTICATION' ? 'key' : 'chat_bubble'} size="md" className="shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0">
            <span className="block font-medium hover:underline">{t.name}</span>
            <span className="block max-w-xs truncate text-xs text-muted-foreground">{t.languageLabel} · {t.preview.body}</span>
          </span>
        </button>
      ),
    },
    { key: 'category', header: 'Categoria', hideBelow: 'md', render: (t) => <Badge tone={t.category === 'MARKETING' ? 'warning' : 'neutral'}>{t.categoryLabel}</Badge> },
    {
      key: 'status', header: 'Situação',
      render: (t) => <span title={[t.rejectedReason, t.statusDetail].filter(Boolean).join(' · ') || undefined}><Badge tone={TEMPLATE_TONE[t.status] ?? 'neutral'}>{t.statusLabel}</Badge>{t.sendable && <span className="mt-0.5 block text-xs text-muted-foreground">usado no Atendimento</span>}</span>,
    },
    { key: 'quality', header: 'Qualidade', hideBelow: 'lg', render: (t) => (t.quality ? <Badge tone={QUALITY[t.quality]?.tone ?? 'neutral'}>{t.qualityLabel}</Badge> : <span className="text-xs text-muted-foreground">—</span>) },
    { key: 'updated', header: 'Atualizado', hideBelow: 'md', render: (t) => <span className="whitespace-nowrap text-muted-foreground" title={t.updatedAt ? dateTime(t.updatedAt) : undefined}>{t.updatedAt ? relative(t.updatedAt) : '—'}</span> },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <SearchBox value={q} onChange={setQ} inputLabel="Buscar modelos" placeholder="Nome ou texto" />
        <Segmented<View> ariaLabel="Situação dos modelos" value={view} onChange={setView} options={[
          { value: 'all', label: `Todos (${live.length})` },
          { value: 'approved', label: `Aprovados (${count('approved')})` },
          { value: 'pending', label: `Em análise (${count('pending')})` },
          { value: 'rejected', label: `Rejeitados (${count('rejected')})` },
          { value: 'paused', label: `Pausados (${count('paused')})` },
        ]} />
        {!ro && (
          <span className="ml-auto flex flex-wrap gap-2">
            <Button variant="outline" loading={sync.isPending} disabled={!configured} onClick={() => sync.mutate()}><Icon name="refresh" aria-hidden />Sincronizar</Button>
            {missing.length > 0 && <Button variant="outline" disabled={!configured} onClick={() => { setPicked(missing.map((r) => r.name)); setRecommendedOpen(true); }}><Icon name="auto_awesome" aria-hidden />Recomendados ({missing.length})</Button>}
            <Button disabled={!configured} onClick={() => setEditor({ mode: 'create', source: null })}><Icon name="add" aria-hidden />Novo modelo</Button>
          </span>
        )}
      </Toolbar>
      {catalog.syncedAt && <p className="m-0 text-xs text-muted-foreground">Sincronizado com a Meta {relative(catalog.syncedAt)}.</p>}

      <Table
        columns={columns}
        rows={rows}
        rowKey={(t) => t.id}
        rowMenuLabel={(t) => `Ações para ${t.name}`}
        rowMenu={(t) => [
          { label: 'Ver modelo', onClick: () => setViewing(t) },
          { label: 'Editar', hidden: ro || !t.editable, onClick: () => setEditor({ mode: 'edit', source: t }) },
          { label: 'Duplicar como novo', hidden: ro || !t.form, onClick: () => setEditor({ mode: 'duplicate', source: t }) },
          { separator: true, hidden: ro },
          { label: 'Excluir', danger: true, hidden: ro, disabled: !t.deletable, onClick: () => void askRemove(t) },
        ]}
        empty={(
          <EmptyState
            compact
            illustration={live.length ? 'filter' : 'documents'}
            title={live.length ? 'Nenhum modelo neste filtro' : 'Nenhum modelo ainda'}
            description={live.length ? 'Troque o filtro ou a busca.' : 'Crie um modelo de utilidade (a Meta aprova em minutos a algumas horas) ou use os recomendados do Atendimento.'}
          />
        )}
      />

      <Modal
        open={!!viewing}
        onClose={() => setViewing(null)}
        placement="drawer"
        size="medium"
        title={viewing?.name ?? 'Modelo'}
        footer={viewing && !ro ? (
          <>
            <Button variant="destructive" className="mr-auto" disabled={!viewing.deletable || remove.isPending} onClick={() => void askRemove(viewing)}>Excluir</Button>
            {viewing.form && <Button variant="outline" onClick={() => { setEditor({ mode: 'duplicate', source: viewing }); setViewing(null); }}>Duplicar</Button>}
            {viewing.editable && <Button onClick={() => { setEditor({ mode: 'edit', source: viewing }); setViewing(null); }}>Editar</Button>}
          </>
        ) : undefined}
      >
        {viewing && (
          <div className="flex flex-col gap-5">
            <p className="m-0 flex flex-wrap items-center gap-2">
              <Badge tone={TEMPLATE_TONE[viewing.status] ?? 'neutral'}>{viewing.statusLabel}</Badge>
              <Badge>{viewing.categoryLabel}</Badge>
              {viewing.quality && <Badge tone={QUALITY[viewing.quality]?.tone ?? 'neutral'}>Qualidade {viewing.qualityLabel?.toLowerCase()}</Badge>}
              <span className="text-xs text-muted-foreground">{viewing.languageLabel}</span>
            </p>
            {viewing.rejectedReason && <Banner tone="danger" title="Motivo da recusa">{viewing.rejectedReason}</Banner>}
            {viewing.statusDetail && <p className="m-0 text-sm text-muted-foreground">{viewing.statusDetail}</p>}
            <WaPreview preview={viewing.preview} auth={viewing.category === 'AUTHENTICATION'} />
            <DescriptionList items={[
              ...(viewing.parameters.length ? [['Parâmetros', viewing.parameters.map((p) => p.label).join(', ')] as [string, string]] : []),
              ['No Atendimento', viewing.category === 'AUTHENTICATION' ? 'Não (só Utilidade e Marketing)' : !viewing.sendable ? 'Disponível depois de aprovado' : viewing.category === 'MARKETING' ? 'Disponível em Enviar modelo, menos para quem pediu para parar as ofertas' : 'Disponível em Enviar modelo'],
              ...(viewing.metaId ? [['ID na Meta', viewing.metaId] as [string, string]] : []),
              ['Atualizado', viewing.updatedAt ? dateTime(viewing.updatedAt) : '—'],
            ]} />
            {!viewing.form && <p className="m-0 text-xs text-muted-foreground">Este modelo usa recursos que o editor não monta (arquivo no cabeçalho, link com variável ou outros botões): edite-o pelo WhatsApp Manager.</p>}
          </div>
        )}
      </Modal>

      <Modal
        open={recommendedOpen}
        onClose={() => setRecommendedOpen(false)}
        placement="drawer"
        size="medium"
        title="Modelos recomendados"
        footer={(
          <>
            <Button variant="outline" onClick={() => setRecommendedOpen(false)} disabled={recommended.isPending}>Cancelar</Button>
            <Button loading={recommended.isPending} disabled={!picked.length} onClick={() => recommended.mutate(picked)}>{picked.length === 1 ? 'Enviar 1 para análise' : `Enviar ${picked.length} para análise`}</Button>
          </>
        )}
      >
        <div className="flex flex-col gap-6">
          <p className="m-0 text-sm text-muted-foreground">Os textos abaixo vão para a análise da Meta em português. Escolha quais enviar: os do Atendimento aparecem em Enviar modelo; os das mensagens automáticas são usados pelas jornadas em Atendimento › Mensagens automáticas. Os de Marketing também aparecem em Enviar modelo, menos para quem pediu para parar, e as jornadas só os enviam para quem aceitou novidades. A Meta cobra cada mensagem.</p>
          {groups.map((g) => (
            <section key={g.key} aria-label={g.label} className="flex flex-col gap-4">
              <h3 className="m-0 text-sm font-semibold">{g.label}</h3>
              {g.items.map((r) => (
                <div key={r.name} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Checkbox label={`${r.label} · ${r.name}`} checked={picked.includes(r.name)} onCheckedChange={(on) => toggle(r.name, on === true)} />
                    <Badge tone={r.category === 'MARKETING' ? 'warning' : 'neutral'}>{r.categoryLabel ?? (r.category === 'MARKETING' ? 'Marketing' : 'Utilidade')}</Badge>
                  </div>
                  <WaPreview compact preview={{ header: r.header ? fill(r.header) : null, body: fill(r.body), footer: r.footer, buttons: (r.buttonList ?? r.buttons.map((text) => ({ type: 'reply' as const, text }))).map((b) => ({ type: b.type === 'url' ? 'URL' : b.type === 'copy_code' ? 'COPY_CODE' : 'QUICK_REPLY', text: b.text })) }} />
                </div>
              ))}
            </section>
          ))}
        </div>
      </Modal>

      {editor && <WhatsAppTemplateDrawer mode={editor.mode} source={editor.source} catalog={catalog} onClose={() => setEditor(null)} onSaved={(row) => { qc.setQueryData<TemplateCatalog>(KEY, (old) => old && { ...old, templates: [...old.templates.filter((t) => t.id !== row.id), row].sort((a, b) => a.name.localeCompare(b.name)) }); void qc.invalidateQueries({ queryKey: ['sa', 'integrations', 'overview'] }); }} />}
    </div>
  );
}
