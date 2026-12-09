import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Banner,
  Button,
  Card,
  Field,
  FormStack,
  MoneyInput,
  Select,
  Skeleton,
  Switch,
  TextInput,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useSaPerms } from '../../ui';
import {
  EFFORT_LABEL,
  MODEL_LABEL,
  POLICY_KEY,
  SETTINGS_KEY,
  type CaptainSettingsView,
  type OfficePolicyView,
} from './types';

interface SettingsResponse {
  settings: CaptainSettingsView;
}

interface TestResponse extends SettingsResponse {
  ok: boolean;
  message: string;
}

/**
 * Super Admin › Captain › Configurações: a chave de API do Claude que todo o Captain usa, o modelo e a inteligência das
 * respostas, e se o Captain está ligado no app dos escritórios, com a franquia padrão e o preço da resposta extra.
 */
export function SettingsTab() {
  return (
    <div className="grid gap-4">
      <KeyCard />
      <AnswersCard />
    </div>
  );
}

function KeyCard() {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: ({ signal }) => api.get<SettingsResponse>('/superadmin/captain/settings', undefined, { signal }),
  });
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  if (q.isLoading) return <Skeleton height={160} />;
  const s = q.data?.settings;
  if (q.isError || !s)
    return (
      <ErrorCard
        title="Não foi possível carregar as configurações do Captain."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );

  const save = async () => {
    setSaving(true);
    try {
      qc.setQueryData(
        SETTINGS_KEY,
        await api.put<SettingsResponse>('/superadmin/captain/settings', { apiKey: key.trim() }),
      );
      setKey('');
      toast.success('Chave salva.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    try {
      const r = await api.post<TestResponse>('/superadmin/captain/settings/test', {});
      qc.setQueryData(SETTINGS_KEY, { settings: r.settings });
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setTesting(false);
    }
  };

  const remove = async () => {
    if (
      !(await confirm({
        title: 'Remover a chave?',
        message: 'Sem a chave, o Captain para de responder em todos os escritórios.',
        confirmLabel: 'Remover',
        danger: true,
      }))
    )
      return;
    try {
      qc.setQueryData(
        SETTINGS_KEY,
        await api.put<SettingsResponse>('/superadmin/captain/settings', { removeKey: true }),
      );
      toast.success('Chave removida.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Card
      className="captain-card"
      title="Chave de API do Claude"
      action={s.ready ? <Badge tone="success">Configurado</Badge> : <Badge tone="warning">Sem chave</Badge>}
    >
      <FormStack>
        <p className="m-0 text-sm text-muted-foreground">
          {s.keySource === 'settings' && (
            <>
              Chave salva, terminada em <b>{s.keyLast4}</b>. Ela fica guardada cifrada e não aparece inteira
              em nenhuma tela.
            </>
          )}
          {s.keySource === 'env' && (
            <>
              Em uso a chave configurada no servidor (ANTHROPIC_API_KEY). Salvar uma chave aqui passa a valer
              no lugar dela.
            </>
          )}
          {!s.keySource && <>O Captain só responde depois que a chave for salva aqui.</>}
        </p>
        {s.lastError && (
          <Banner tone="danger">
            A chave foi recusada{s.lastErrorAt ? ` em ${dateTime(s.lastErrorAt)}` : ''}: {s.lastError} Confira
            a chave e salve de novo.
          </Banner>
        )}
        {canWrite && (
          <>
            <Field
              label={s.keySource === 'settings' ? 'Trocar a chave' : 'Chave de API'}
              htmlFor="captain-key"
              hint="Começa com sk-ant-."
            >
              <TextInput
                id="captain-key"
                type="password"
                autoComplete="off"
                placeholder="sk-ant-…"
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button loading={saving} disabled={!key.trim()} onClick={() => void save()}>
                Salvar
              </Button>
              <Button variant="outline" loading={testing} disabled={!s.ready} onClick={() => void test()}>
                Testar
              </Button>
              {s.keySource === 'settings' && (
                <Button variant="outline" onClick={() => void remove()}>
                  Remover
                </Button>
              )}
            </div>
          </>
        )}
      </FormStack>
    </Card>
  );
}

function AnswersCard() {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: POLICY_KEY,
    queryFn: ({ signal }) =>
      api.get<{ policy: OfficePolicyView }>('/superadmin/captain/offices/policy', undefined, { signal }),
  });
  const [draft, setDraft] = useState<OfficePolicyView | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (q.data) setDraft(q.data.policy);
  }, [q.data]);

  if (q.isLoading) return <Skeleton height={200} />;
  if (q.isError || !draft)
    return (
      <ErrorCard
        title="Não foi possível carregar as opções do Captain."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );
  const set = (patch: Partial<OfficePolicyView>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.put<{ policy: OfficePolicyView }>('/superadmin/captain/offices/policy', {
        enabled: draft.enabled,
        model: draft.model,
        effort: draft.effort,
        extraActionCents: draft.extraActionCents,
        defaultIncludedActions: draft.defaultIncludedActions,
        defaultDocuments: draft.defaultDocuments,
        defaultAssistants: draft.defaultAssistants,
      });
      qc.setQueryData(POLICY_KEY, r);
      void qc.invalidateQueries({ queryKey: ['sa', 'captain', 'offices', 'list'] });
      toast.success('Opções do Captain salvas.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="Como o Captain responde"
      action={
        canWrite && (
          <Button loading={saving} onClick={() => void save()}>
            Salvar opções
          </Button>
        )
      }
    >
      <FormStack>
        <Switch
          checked={draft.enabled}
          disabled={!canWrite}
          onChange={(v) => set({ enabled: v })}
          label="Captain ligado no app dos escritórios"
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Modelo" htmlFor="captain-model" hint="Qual Claude responde.">
            <Select
              id="captain-model"
              disabled={!canWrite}
              value={draft.model}
              onChange={(e) => set({ model: e.target.value })}
              options={draft.models.map((m) => ({ value: m, label: MODEL_LABEL[m] ?? m }))}
            />
          </Field>
          <Field
            label="Inteligência"
            htmlFor="captain-effort"
            hint="Quanto o Captain pensa antes de responder: mais inteligência, respostas mais cuidadosas, mais lentas e mais caras."
          >
            <Select
              id="captain-effort"
              disabled={!canWrite}
              value={draft.effort}
              onChange={(e) => set({ effort: e.target.value })}
              options={draft.efforts.map((e) => ({ value: e, label: EFFORT_LABEL[e] ?? e }))}
            />
          </Field>
          <Field
            label="Franquia padrão por mês"
            htmlFor="captain-default"
            hint="Respostas incluídas nos planos sem franquia própria."
          >
            <TextInput
              id="captain-default"
              inputMode="numeric"
              disabled={!canWrite}
              value={String(draft.defaultIncludedActions)}
              onChange={(e) =>
                set({ defaultIncludedActions: Number(e.target.value.replace(/\D/g, '') || 0) })
              }
            />
          </Field>
          <Field
            label="Preço da resposta extra"
            htmlFor="captain-extra"
            hint="Zero: o Captain para quando a franquia do mês acaba."
          >
            <MoneyInput
              id="captain-extra"
              disabled={!canWrite}
              value={(draft.extraActionCents / 100).toFixed(2)}
              onChange={(v) => set({ extraActionCents: Math.round(Number(v ?? 0) * 100) })}
            />
          </Field>
          <Field
            label="Documentos por escritório"
            htmlFor="captain-documents"
            hint="Quantos documentos a base de conhecimento aceita nos planos sem número próprio."
          >
            <TextInput
              id="captain-documents"
              inputMode="numeric"
              disabled={!canWrite}
              value={String(draft.defaultDocuments)}
              onChange={(e) => set({ defaultDocuments: Number(e.target.value.replace(/\D/g, '') || 0) })}
            />
          </Field>
          <Field
            label="Assistentes por escritório"
            htmlFor="captain-assistants"
            hint="Quantos assistentes do Captain o escritório pode ter nos planos sem número próprio."
          >
            <TextInput
              id="captain-assistants"
              inputMode="numeric"
              disabled={!canWrite}
              value={String(draft.defaultAssistants)}
              onChange={(e) => set({ defaultAssistants: Number(e.target.value.replace(/\D/g, '') || 0) })}
            />
          </Field>
        </div>
      </FormStack>
    </Card>
  );
}
