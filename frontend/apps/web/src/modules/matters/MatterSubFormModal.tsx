import { TabPanel, ModalActions } from '@orvya/ui';
import { useEditorGuard } from '@/lib/useEditorGuard';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Autocomplete,
  Banner,
  Button,
  Checkbox,
  DateInput,
  Field,
  FormRow,
  FormStack,
  MaskedInput,
  Modal,
  Select,
  Segmented,
  useConfirm,
  useToast,
  RichTextEditor,
  type AcOption,
} from '@orvya/ui';
import {
  COURT_SEARCH_TYPE_LABEL,
  COURT_SEARCH_TYPES,
  INSTANCE_LABEL,
  INSTANCES,
  type Instance,
} from '@orvya/shared';
import type { QuickAddProps } from '@/app/quickAdd';
import { api, ApiError } from '@/lib/api';
import { useMe, useRefreshMe } from '@/lib/auth';
import { brasiliaDateTime, toBrasilia } from '@/lib/brasilia';
import { applyApiErrors } from '@/lib/forms';
import { isCivilDate, splitDateTime, todayIso } from '@/lib/format';
import { suggest, useMembers } from '@/lib/lookups';
import { CaptainRewriteButton } from '@/modules/captain/CaptainRewrite';
import { instanceLabel, type MatterInstanceRow, type Movement } from './types';

const VALIDATION = 'Revise os campos indicados';

/** Modal "Andamento manual" (doc 01 §3.8): rich text, responsável, data e hora, e o compartilhamento com o cliente no portal. */
export function MovementModal({
  matterId,
  matterLabel,
  movement,
  onClose,
  onSaved,
  onReload,
}: {
  matterId?: string;
  matterLabel?: string;
  movement?: Movement;
  onClose: () => void;
  onSaved?: (m: Movement) => void;
  /** O andamento como outra pessoa o deixou, para reabrir o formulário com ele. */
  onReload?: (current: Movement) => void;
}) {
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const { members } = useMembers();
  // Sem hora, o andamento é gravado à meia-noite de Brasília: vale o dia, o mesmo em qualquer fuso.
  const recorded = movement && brasiliaDateTime(movement.occurredAt);
  const initial = !recorded
    ? { date: todayIso(), time: '' }
    : recorded.time === '00:00'
      ? { date: recorded.date, time: '' }
      : splitDateTime(movement!.occurredAt);
  const [matter, setMatter] = useState<AcOption | null>(
    matterId ? { id: matterId, label: matterLabel ?? movement?.matter?.title ?? 'Processo' } : null,
  );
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
  const save = () =>
    flight(async () => {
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
        const when = toBrasilia(day!, time);
        // 00:00 de Brasília vale como "sem hora": a hora de outro fuso que cai ali perderia a hora e mudaria de dia.
        if (time !== '00:00' && when.time === '00:00') when.time = '00:01';
        const body = {
          contentHtml: html,
          responsibleId,
          ...when,
          instanceId: movement?.instanceId ?? null,
          shareWithClient,
        };
        const saved = movement
          ? await api.put<Movement>(
              `/matters/${matter!.id}/movements/${movement.id}`,
              body,
              ...(movement.version ? [{ 'If-Match': movement.version }] : []),
            )
          : await api.post<Movement>(`/matters/${matter!.id}/movements`, body);
        qc.invalidateQueries({ queryKey: ['matters'] });
        qc.invalidateQueries({ queryKey: ['movements'] });
        toast.success(movement ? 'O andamento foi atualizado.' : 'O andamento foi adicionado.', {
          id: toastId,
        });
        onSaved?.(saved);
        editor.commit();
        onClose();
      } catch (e) {
        if (e instanceof ApiError && e.code === 'VALIDATION_ERROR') setErrors(e.fieldErrors);
        applyApiErrors(e, null, toast, toastId);
        const current =
          e instanceof ApiError && e.code === 'VERSION_CONFLICT'
            ? (e.details?.movement as Movement | undefined)
            : undefined;
        if (
          current &&
          onReload &&
          (await confirm({
            title: 'Andamento alterado por outra pessoa',
            message:
              'Alguém salvou este andamento enquanto você editava. Carregar a versão atual descarta o que você digitou aqui.',
            confirmLabel: 'Carregar a versão atual',
            cancelLabel: 'Continuar editando',
          }))
        )
          onReload(current);
      } finally {
        setBusy(false);
      }
    });

  return (
    <Modal
      open
      onClose={requestClose}
      title={movement ? 'Editar andamento' : 'Adicionar andamento'}
      footer={<ModalActions onCancel={requestClose} confirmLabel="Salvar" onConfirm={save} loading={busy} />}
    >
      <FormStack>
        {!matterId && (
          <Field label="Processo" required error={errors.matter}>
            <Autocomplete
              aria-label="Processo"
              placeholder="Digite o título ou número do processo"
              value={matter}
              onChange={setMatter}
              load={suggest('matter')}
              invalid={!!errors.matter}
            />
          </Field>
        )}
        <Field
          label="Andamento"
          required
          error={errors.contentHtml}
          labelExtra={
            <CaptainRewriteButton
              format="html"
              value={html}
              onApply={setHtml}
              matterId={matter?.id ?? null}
            />
          }
        >
          <RichTextEditor
            value={html}
            onChange={setHtml}
            invalid={!!errors.contentHtml}
            ariaLabel="Texto do andamento"
          />
        </Field>
        <FormRow>
          <Field label="Responsável" htmlFor="mv-resp" error={errors.responsibleId}>
            <Select
              id="mv-resp"
              value={responsibleId}
              onChange={(e) => setResponsibleId(e.target.value)}
              options={members
                .filter((m) => m.status === 'ACTIVE')
                .map((m) => ({ value: m.userId, label: m.name }))}
            />
          </Field>
          <Field label="Data e hora" required error={errors.date || errors.time}>
            <DateInput
              aria-label="Data e hora"
              value={day}
              onChange={setDay}
              invalid={!!errors.date || !!errors.time}
              timeFields={[{ label: 'Hora', value: time, onChange: setTime }]}
            />
          </Field>
        </FormRow>
        <Field error={errors.shareWithClient}>
          <Checkbox
            label="Compartilhar com o cliente no portal"
            checked={shareWithClient}
            onCheckedChange={(checked) => setShareWithClient(checked === true)}
          />
        </Field>
      </FormStack>
    </Modal>
  );
}

interface InstancesResp {
  root: { instance: Instance | null };
  items: MatterInstanceRow[];
}

/** Modal Recurso/Desdobramento (730px) com abas "Buscar no tribunal" | "Adicionar manualmente" (screenshot 17). */
function InstanceModal({
  kind,
  matterId,
  onClose,
  onSaved,
}: {
  kind: 'APPEAL' | 'INCIDENT';
  matterId: string;
  onClose: () => void;
  onSaved?: (r: unknown) => void;
}) {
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
  const inst = useQuery({
    queryKey: ['matters', matterId, 'instances'],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.get<InstancesResp>(`/matters/${matterId}/instances`, undefined, { signal }),
  });
  const limit = me.plan?.limits.monitoredLawsuits ?? 0;
  const used = me.plan?.usage.monitoredLawsuits ?? 0;
  const noSlots = limit - used < 1;
  const [monitor, setMonitor] = useState(false);
  const title = kind === 'APPEAL' ? 'Adicionar recurso' : 'Adicionar desdobramento';
  const instanceOpts = INSTANCES.filter((i) =>
    kind === 'APPEAL' ? i !== 'FIRST' && i !== 'OTHER' : i !== 'OTHER',
  ).map((i) => ({ value: i, label: INSTANCE_LABEL[i] }));
  const origins = [
    { value: 'ROOT', label: instanceLabel(inst.data?.root.instance) || '1º Grau' },
    ...(inst.data?.items ?? []).map((c) => ({
      value: c.id,
      label: `${c.kind === 'APPEAL' ? 'Recurso' : 'Desdobramento'} — ${instanceLabel(c.instance)}${c.court ? ` (${c.court.code})` : ''}`,
    })),
  ];

  const editor = useEditorGuard({ mode, parentId, instance, court, searchType, cnj, monitor }, busy);
  const requestClose = () => editor.close(onClose);
  const flight = useSingleFlight();
  const save = () =>
    flight(async () => {
      const errs: Record<string, string> = {};
      if (!instance) errs.instance = 'Obrigatório';
      if (!court) errs.courtId = 'Obrigatório';
      if (mode === 'AUTO' && !searchType) errs.searchType = 'Obrigatório';
      if (mode === 'AUTO' && searchType === 'CNJ' && cnj.replace(/\D/g, '').length !== 20)
        errs.cnjNumber = 'Número CNJ inválido';
      setErrors(errs);
      if (Object.keys(errs).length) return toast.error(VALIDATION);
      setBusy(true);
      const toastId = toast.loading(
        `${mode === 'AUTO' ? 'Buscando no tribunal e adicionando' : 'Adicionando'} ${kind === 'APPEAL' ? 'recurso' : 'desdobramento'}…`,
      );
      try {
        const r = await api.post<{ found?: boolean; isMonitored: boolean }>(
          `/matters/${matterId}/instances`,
          {
            kind,
            mode,
            monitor,
            parentId: kind === 'INCIDENT' && parentId !== 'ROOT' ? parentId : null,
            instance,
            courtId: court!.id,
            searchType: mode === 'AUTO' ? searchType : null,
            cnjNumber: cnj || null,
          },
        );
        qc.invalidateQueries({ queryKey: ['matters'] });
        refreshMe();
        if (monitor && !r.isMonitored)
          toast.warning(
            'Cadastro concluído. O monitoramento ficou desligado porque não há vagas disponíveis.',
            { id: toastId },
          );
        // Não localizado no tribunal: o vínculo foi salvo, mas com falha (resultado parcial).
        else if (mode === 'AUTO' && r.found === false)
          toast.warning(
            'Processo não localizado no tribunal. O vínculo foi registrado com falha de conexão.',
            { id: toastId },
          );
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

  const monitorField = (
    // Nomeado pelo rótulo visível ("Monitoramento"), como os demais campos (WCAG 2.5.3).
    <Field label="Monitoramento" htmlFor="inst-monitor">
      <Select
        id="inst-monitor"
        value={monitor ? 'yes' : 'no'}
        onChange={(e) => setMonitor(e.target.value === 'yes')}
        options={[
          { value: 'no', label: 'Somente cadastrar' },
          { value: 'yes', label: 'Monitorar após cadastrar' },
        ]}
      />
    </Field>
  );

  return (
    <Modal
      open
      onClose={requestClose}
      size="wide"
      title={title}
      // Texto de apoio do modal (visível e ligado ao diálogo), no lugar do ⓘ dentro do título, que só abria com o mouse
      // e entrava no nome do diálogo.
      description="Fica vinculado ao processo principal."
      footer={<ModalActions onCancel={requestClose} confirmLabel={title} onConfirm={save} loading={busy} />}
    >
      <div className="mb-6">
        <Segmented<'AUTO' | 'MANUAL'>
          idPrefix="tabs-mattersubformmodal-1"
          ariaLabel="Modo"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'AUTO', label: 'Buscar no tribunal' },
            { value: 'MANUAL', label: 'Adicionar manualmente' },
          ]}
        />
      </div>
      <TabPanel idPrefix="tabs-mattersubformmodal-1" value={mode}>
        {/* Na ordem de preenchimento: onde está o processo, como localizá-lo (ou o número) e, por fim, se ele será monitorado. */}
        <FormStack>
          {kind === 'INCIDENT' && (
            <Field label="Desdobramento de" required htmlFor="inst-parent">
              <Select
                id="inst-parent"
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                options={origins}
              />
            </Field>
          )}
          <FormRow>
            <Field label="Instância" required error={errors.instance} htmlFor="inst-inst">
              <Select
                id="inst-inst"
                value={instance}
                invalid={!!errors.instance}
                onChange={(e) => setInstance(e.target.value)}
                options={instanceOpts}
              />
            </Field>
            <Field label="Tribunal" required error={errors.courtId}>
              <Autocomplete
                aria-label="Tribunal"
                placeholder="Selecione o tribunal"
                value={court}
                onChange={setCourt}
                load={suggest('court')}
                invalid={!!errors.courtId}
              />
            </Field>
          </FormRow>
          {mode === 'AUTO' ? (
            <>
              <FormRow>
                <Field label="Tipo de pesquisa" required error={errors.searchType} htmlFor="inst-st">
                  <Select
                    id="inst-st"
                    value={searchType}
                    invalid={!!errors.searchType}
                    placeholder="Selecione o tipo de pesquisa"
                    onChange={(e) => setSearchType(e.target.value)}
                    options={COURT_SEARCH_TYPES.map((t) => ({ value: t, label: COURT_SEARCH_TYPE_LABEL[t] }))}
                  />
                </Field>
                {searchType === 'CNJ' && (
                  <Field label="Número do processo" required error={errors.cnjNumber} htmlFor="inst-cnj">
                    <MaskedInput
                      id="inst-cnj"
                      mask="cnj"
                      value={cnj}
                      onChange={setCnj}
                      placeholder="0000000-00.0000.0.00.0000"
                      invalid={!!errors.cnjNumber}
                    />
                  </Field>
                )}
              </FormRow>
              <FormRow>{monitorField}</FormRow>
              {noSlots ? (
                <Banner tone="warning">
                  Não há vagas para novos monitoramentos. Você ainda pode consultar e cadastrar.
                </Banner>
              ) : (
                // O Banner já traz o ícone do tom (informação): o texto vai direto, sem um segundo ícone.
                <Banner>
                  A consulta não consome vagas. Monitorar um CNJ ainda não monitorado usa uma vaga.
                </Banner>
              )}
            </>
          ) : (
            <FormRow>
              <Field label="Número" error={errors.cnjNumber} htmlFor="inst-cnj-m">
                <MaskedInput
                  id="inst-cnj-m"
                  mask="cnj"
                  value={cnj}
                  onChange={setCnj}
                  placeholder="Digite o número do processo"
                  invalid={!!errors.cnjNumber}
                />
              </Field>
              {monitorField}
            </FormRow>
          )}
        </FormStack>
      </TabPanel>
    </Modal>
  );
}

/** Modais do módulo de processos acionados pelo menu "+" (Andamento manual, Recurso, Desdobramento). */
export default function MatterSubFormModal({ kind, context, onClose }: QuickAddProps) {
  if (kind === 'APPEAL' || kind === 'INCIDENT') {
    if (!context.matterId)
      return (
        <Modal
          open
          onClose={onClose}
          title={kind === 'APPEAL' ? 'Adicionar recurso' : 'Adicionar desdobramento'}
          smallTitle
          footer={<Button onClick={onClose}>Fechar</Button>}
        >
          <p>Abra um processo para adicionar recursos e desdobramentos.</p>
        </Modal>
      );
    return (
      <InstanceModal kind={kind} matterId={context.matterId} onClose={onClose} onSaved={context.onSaved} />
    );
  }
  return (
    <MovementModal
      matterId={context.matterId}
      matterLabel={context.matterLabel}
      onClose={onClose}
      onSaved={context.onSaved}
    />
  );
}
