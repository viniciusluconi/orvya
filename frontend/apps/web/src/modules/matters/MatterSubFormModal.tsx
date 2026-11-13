import { Tooltip } from '@orvya/ui';
import { TabPanel } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon, Autocomplete, Banner, Button, Checkbox, DateInput, Field, FormRow, FormStack, MaskedInput, Modal, Select, Tabs, TimeInput, useToast, RichTextEditor, type AcOption } from '@orvya/ui';
import { COURT_SEARCH_TYPE_LABEL, COURT_SEARCH_TYPES, INSTANCE_LABEL, INSTANCES, type Instance } from '@orvya/shared';
import type { QuickAddProps } from '@/app/quickAdd';
import { api, ApiError } from '@/lib/api';
import { useMe, useRefreshMe } from '@/lib/auth';
import { applyApiErrors } from '@/lib/forms';
import { isCivilDate, splitDateTime, todayIso } from '@/lib/format';
import { suggest, useMembers } from '@/lib/lookups';
import { instanceLabel, type MatterInstanceRow, type Movement } from './types';

const VALIDATION = 'Revise os campos indicados';

/** Modal "Andamento manual" (doc 01 §3.8): rich text, responsável, data e hora, e o compartilhamento com o cliente no portal. */
export function MovementModal({ matterId, matterLabel, movement, onClose, onSaved }: { matterId?: string; matterLabel?: string; movement?: Movement; onClose: () => void; onSaved?: (m: Movement) => void }) {
  const me = useMe();
  const toast = useToast();
  const qc = useQueryClient();
  const { members } = useMembers();
  const initial = movement ? splitDateTime(movement.occurredAt) : { date: todayIso(), time: '' };
  const [matter, setMatter] = useState<AcOption | null>(matterId ? { id: matterId, label: matterLabel ?? movement?.matter?.title ?? 'Processo' } : null);
  const [html, setHtml] = useState(movement?.contentHtml ?? '');
  const [responsibleId, setResponsibleId] = useState(movement?.responsibleId ?? me.user.id);
  const [day, setDay] = useState<string | null>(initial.date);
  const [time, setTime] = useState(initial.time);
  // Editar preserva a escolha gravada: o corpo sem o campo valia como "não compartilhar" e tirava o andamento do portal.
  const [shareWithClient, setShareWithClient] = useState(movement?.shareWithClient ?? false);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const editor = useEditorGuard({ matter, html, responsibleId, day, time, shareWithClient }, busy);
  const requestClose = () => editor.close(onClose);
  const flight = useSingleFlight();
  const save = () => flight(async () => {
    const errs: Record<string, string> = {};
    if (!matter) errs.matter = 'Obrigatório';
    if (!html.replace(/<[^>]+>/g, '').trim()) errs.contentHtml = 'Obrigatório';
    if (!day || !isCivilDate(day)) errs.date = 'Informe uma data válida';
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) errs.time = 'Hora inválida';
    setErrors(errs);
    if (Object.keys(errs).length) return toast.error(VALIDATION);
    setBusy(true);
    const toastId = toast.loading(movement ? 'Salvando andamento…' : 'Adicionando andamento…');
    try {
      const body = { contentHtml: html, responsibleId, date: day, time: time || null, instanceId: movement?.instanceId ?? null, shareWithClient };
      const saved = movement
        ? await api.put<Movement>(`/matters/${matter!.id}/movements/${movement.id}`, body)
        : await api.post<Movement>(`/matters/${matter!.id}/movements`, body);
      qc.invalidateQueries({ queryKey: ['matters'] });
      qc.invalidateQueries({ queryKey: ['movements'] });
      toast.success(movement ? 'O andamento foi atualizado.' : 'O andamento foi adicionado.', { id: toastId });
      onSaved?.(saved);
      editor.commit();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
      applyApiErrors(e, null, toast, toastId);
    } finally {
      setBusy(false);
    }
  });

  return (
    <Modal
      open
      onClose={requestClose}
      title={movement ? 'Editar andamento' : 'Adicionar andamento'}
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>Cancelar</Button>
          <Button loading={busy} onClick={save}>Salvar</Button>
        </>
      }
    >
      <FormStack>
        {!matterId && (
          <Field label="Processo" required error={errors.matter}>
            <Autocomplete aria-label="Processo" placeholder="Digite o título ou número do processo" value={matter} onChange={setMatter} load={suggest('matter')} invalid={!!errors.matter} />
          </Field>
        )}
        <Field label="Andamento" required error={errors.contentHtml}>
          <RichTextEditor value={html} onChange={setHtml} invalid={!!errors.contentHtml} ariaLabel="Texto do andamento" />
        </Field>
        <FormRow cols={3}>
          <Field label="Responsável" htmlFor="mv-resp" error={errors.responsibleId}>
            <Select id="mv-resp" value={responsibleId} onChange={(e) => setResponsibleId(e.target.value)} options={members.filter((m) => m.status === 'ACTIVE').map((m) => ({ value: m.userId, label: m.name }))} />
          </Field>
          <Field label="Data" required error={errors.date}>
            <DateInput aria-label="Data" value={day} onChange={setDay} invalid={!!errors.date} />
          </Field>
          <Field label="Hora" error={errors.time}>
            <TimeInput aria-label="Hora" value={time} onChange={setTime} invalid={!!errors.time} />
          </Field>
        </FormRow>
        <Field hint="Os clientes do processo com acesso ao Portal do Cliente passam a ver este andamento. Compartilhar exige poder editar o processo." error={errors.shareWithClient}>
          <Checkbox label="Compartilhar com o cliente no portal" checked={shareWithClient} onCheckedChange={(checked) => setShareWithClient(checked === true)} />
        </Field>
      </FormStack>
    </Modal>
  );
}

interface InstancesResp {
  root: { instance: Instance | null };
  items: MatterInstanceRow[];
}

/** Modal Recurso/Desdobramento (730px) com abas "Buscar automaticamente no tribunal" | "Adicionar manualmente" (screenshot 17). */
function InstanceModal({ kind, matterId, onClose, onSaved }: { kind: 'APPEAL' | 'INCIDENT'; matterId: string; onClose: () => void; onSaved?: (r: unknown) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const me = useMe();
  const refreshMe = useRefreshMe();
  const [mode, setMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [parentId, setParentId] = useState('ROOT');
  const [instance, setInstance] = useState<string>(kind === 'APPEAL' ? 'SECOND' : 'SECOND');
  const [court, setCourt] = useState<AcOption | null>(null);
  const [searchType, setSearchType] = useState<string>('');
  const [cnj, setCnj] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const inst = useQuery({ queryKey: ['matters', matterId, 'instances'], queryFn: ({ signal }: { signal: AbortSignal }) => api.get<InstancesResp>(`/matters/${matterId}/instances`, undefined, { signal }) });
  const limit = me.plan?.limits.monitoredLawsuits ?? 0;
  const used = me.plan?.usage.monitoredLawsuits ?? 0;
  const noSlots = limit - used < 1;
  const [monitor,setMonitor]=useState(false);
  const title = kind === 'APPEAL' ? 'Adicionar recurso' : 'Adicionar desdobramento';
  const instanceOpts = INSTANCES.filter((i) => (kind === 'APPEAL' ? i !== 'FIRST' && i !== 'OTHER' : i !== 'OTHER')).map((i) => ({ value: i, label: INSTANCE_LABEL[i] }));
  const origins = [{ value: 'ROOT', label: instanceLabel(inst.data?.root.instance) || '1º Grau' }, ...(inst.data?.items ?? []).map((c) => ({ value: c.id, label: `${c.kind === 'APPEAL' ? 'Recurso' : 'Desdobramento'} — ${instanceLabel(c.instance)}${c.court ? ` (${c.court.code})` : ''}` }))];

  const editor = useEditorGuard({ mode, parentId, instance, court, searchType, cnj, monitor }, busy);
  const requestClose = () => editor.close(onClose);
  const flight = useSingleFlight();
  const save = () => flight(async () => {
    const errs: Record<string, string> = {};
    if (!instance) errs.instance = 'Obrigatório';
    if (!court) errs.courtId = 'Obrigatório';
    if (mode === 'AUTO' && !searchType) errs.searchType = 'Obrigatório';
    if (mode === 'AUTO' && searchType === 'CNJ' && cnj.replace(/\D/g, '').length !== 20) errs.cnjNumber = 'Número CNJ inválido';
    setErrors(errs);
    if (Object.keys(errs).length) return toast.error(VALIDATION);
    setBusy(true);
    const toastId = toast.loading(`${mode === 'AUTO' ? 'Buscando no tribunal e adicionando' : 'Adicionando'} ${kind === 'APPEAL' ? 'recurso' : 'desdobramento'}…`);
    try {
      const r = await api.post<{ found?: boolean; isMonitored: boolean }>(`/matters/${matterId}/instances`, {
        kind,
        mode,
        monitor,
        parentId: kind === 'INCIDENT' && parentId !== 'ROOT' ? parentId : null,
        instance,
        courtId: court!.id,
        searchType: mode === 'AUTO' ? searchType : null,
        cnjNumber: cnj || null,
      });
      qc.invalidateQueries({ queryKey: ['matters'] });
      refreshMe();
      if (monitor && !r.isMonitored) toast.warning('Cadastro concluído. O monitoramento ficou desligado porque não há vagas disponíveis.', { id: toastId });
      // Não localizado no tribunal: o vínculo foi salvo, mas com falha (resultado parcial).
      else if (mode === 'AUTO' && r.found === false) toast.warning('Processo não localizado no tribunal. O vínculo foi registrado com falha de conexão.', { id: toastId });
      else toast.success(`${kind === 'APPEAL' ? 'Recurso' : 'Desdobramento'} adicionado.`, { id: toastId });
      onSaved?.(r);
      editor.commit();
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
      applyApiErrors(e, null, toast, toastId);
    } finally {
      setBusy(false);
    }
  });

  return (
    <Modal
      open
      onClose={requestClose}
      width={730}
      title={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-3)' }}>
          {title}
          <Tooltip content="Recursos e desdobramentos ficam vinculados ao processo principal e aparecem no card “Recursos e desdobramentos”."><span style={{ display: 'inline-flex' }}>
            <Icon name="info" size="sm" className="text-muted-foreground" aria-label="Informação" />
          </span></Tooltip>
        </span>
      }
      footer={
        <>
          <Button variant="outline" onClick={requestClose}>Cancelar</Button>
          <Button loading={busy} onClick={save}>{title}</Button>
        </>
      }
    >
      <div style={{ marginBottom: 'var(--space-6)' }}>
        <Tabs<'AUTO' | 'MANUAL'> idPrefix="tabs-mattersubformmodal-1" ariaLabel="Modo" value={mode} onChange={setMode} items={[{ key: 'AUTO', label: 'Buscar automaticamente no tribunal' }, { key: 'MANUAL', label: 'Adicionar manualmente' }]} />
      </div><TabPanel idPrefix="tabs-mattersubformmodal-1" value={mode}>
      <FormStack>
        {kind === 'INCIDENT' && (
          <Field label="Desdobramento de" required htmlFor="inst-parent">
            <Select id="inst-parent" value={parentId} onChange={(e) => setParentId(e.target.value)} options={origins} />
          </Field>
        )}
        <Field label="Instância" required error={errors.instance} htmlFor="inst-inst">
          <Select id="inst-inst" value={instance} invalid={!!errors.instance} onChange={(e) => setInstance(e.target.value)} options={instanceOpts} />
        </Field>
        <Field label="Tribunal" required error={errors.courtId}>
          <Autocomplete aria-label="Tribunal" placeholder="Selecione um tribunal..." value={court} onChange={setCourt} load={suggest('court')} invalid={!!errors.courtId} />
        </Field>
        <Field label="Monitoramento"><Select aria-label="Monitorar este recurso" value={monitor?'yes':'no'} onChange={e=>setMonitor(e.target.value==='yes')} options={[{value:'no',label:'Somente cadastrar'},{value:'yes',label:'Monitorar após cadastrar'}]}/></Field>
        {mode === 'AUTO' ? (
          <>
            <Field label="Tipo de pesquisa" required error={errors.searchType} htmlFor="inst-st">
              <Select id="inst-st" value={searchType} invalid={!!errors.searchType} placeholder="Selecione um tipo de pesquisa..." onChange={(e) => setSearchType(e.target.value)} options={COURT_SEARCH_TYPES.map((t) => ({ value: t, label: COURT_SEARCH_TYPE_LABEL[t] }))} />
            </Field>
            {searchType === 'CNJ' && (
              <Field label="Número do processo" required error={errors.cnjNumber} htmlFor="inst-cnj">
                <MaskedInput id="inst-cnj" mask="cnj" value={cnj} onChange={setCnj} placeholder="0000000-00.0000.0.00.0000" invalid={!!errors.cnjNumber} />
              </Field>
            )}
            {noSlots ? (
              <Banner tone="warning">Não há vagas para novos monitoramentos. Você pode consultar e cadastrar o recurso.</Banner>
            ) : (
              <Banner>
                <span style={{ display: 'inline-flex', gap: 'var(--space-3)', alignItems: 'center' }}>
                  <Icon name="info" size="sm" aria-hidden />
                  <span>
                    A consulta não consome vagas. Monitorar outro CNJ utiliza uma vaga; o mesmo CNJ compartilha a vaga existente.
                  </span>
                </span>
              </Banner>
            )}
          </>
        ) : (
          <Field label="Número" error={errors.cnjNumber} htmlFor="inst-cnj-m">
            <MaskedInput id="inst-cnj-m" mask="cnj" value={cnj} onChange={setCnj} placeholder="Digite o número do processo" invalid={!!errors.cnjNumber} />
          </Field>
        )}
      </FormStack>
    </TabPanel></Modal>
  );
}

/** Modais do módulo de processos acionados pelo menu "+" (Andamento manual, Recurso, Desdobramento). */
export default function MatterSubFormModal({ kind, context, onClose }: QuickAddProps) {
  if (kind === 'APPEAL' || kind === 'INCIDENT') {
    if (!context.matterId)
      return (
        <Modal open onClose={onClose} title={kind === 'APPEAL' ? 'Adicionar recurso' : 'Adicionar desdobramento'} smallTitle footer={<Button onClick={onClose}>Fechar</Button>}>
          <p>Abra um processo para adicionar recursos e desdobramentos.</p>
        </Modal>
      );
    return <InstanceModal kind={kind} matterId={context.matterId} onClose={onClose} onSaved={context.onSaved} />;
  }
  return <MovementModal matterId={context.matterId} matterLabel={context.matterLabel} onClose={onClose} onSaved={context.onSaved} />;
}
