import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Banner,
  Button,
  Card,
  DescriptionList,
  Field,
  FormStack,
  Modal,
  Skeleton,
  Switch,
  Table,
  TextInput,
  useConfirm,
  useToast,
  COLUMN_WIDTH,
} from '@orvya/ui';
import { ErrorCard } from '@/components/ErrorCard';
import { api, errorMessage, fileErrorMessage } from '@/lib/api';
import { date, dateTime } from '@/lib/format';
import { useSaPerms } from '../../ui';

/** Versão da base jurídica, como o servidor devolve (LegalBaseAdmin::versionView). */
interface LegalVersion {
  id: string;
  version: number;
  label: string | null;
  baseDate: string;
  isActive: boolean;
  fileName: string;
  sectionCount: number;
  verifyCount: number;
  verifySections: number;
  tokens: number;
  coreTokens: number;
  warnings: string[];
  activatedAt: string | null;
  createdAt: string;
  /** O que cada uso deixaria de levar, com os orçamentos atuais. */
  leftOut?: LeftOut[];
}

type Budget = 'budget' | 'deepBudget' | 'triageBudget';

interface LeftOut {
  use: string;
  setting: Budget;
  budget: number;
  /** Orçamento em que todas as seções do uso cabem. */
  needed: number;
  sections: string[];
}

interface LegalSettings {
  budget: number;
  deepBudget: number;
  deepFull: boolean;
  triageBudget: number;
}

interface LegalView {
  versions: LegalVersion[];
  settings: LegalSettings;
  defaults: LegalSettings;
}

interface SectionRow {
  id?: string;
  position: number;
  partNumber: string;
  number: string;
  title: string;
  verifyCount: number;
  isCore: boolean;
  tokens: number;
  excerpt: string;
}

interface Preview {
  fileName: string;
  label: string | null;
  baseDate: string;
  sectionCount: number;
  verifyCount: number;
  verifySections: number;
  tokens: number;
  coreTokens: number;
  warnings: string[];
  sameAsVersion: number | null;
  sections: SectionRow[];
}

const KEY = ['sa', 'captain', 'legal-base'] as const;
const PATH = '/superadmin/captain/legal-base';
const num = (n: number) => n.toLocaleString('pt-BR');
const BUDGET_LABEL: Record<Budget, string> = {
  budget: 'Pergunta comum',
  deepBudget: 'Análise profunda',
  triageBudget: 'Triagem de publicações',
};

/** As seções que não cabem nos orçamentos atuais, por uso, e o orçamento que resolve. */
function LeftOutList({ items }: { items: LeftOut[] }) {
  const raise = (Object.keys(BUDGET_LABEL) as Budget[]).flatMap((k) => {
    const needed = Math.max(0, ...items.filter((i) => i.setting === k).map((i) => i.needed));
    return needed ? [`${BUDGET_LABEL[k]} em pelo menos ${num(needed)}`] : [];
  });
  return (
    <>
      <ul className="m-0 list-disc pl-5">
        {items.map((i) => (
          <li key={i.use}>
            {i.use}: {i.sections.join('; ')}
          </li>
        ))}
      </ul>
      <p className="mt-2 mb-0">
        Para levar tudo, deixe {raise.join(' e ')} em “Quanto da base vai em cada pergunta”.
      </p>
    </>
  );
}

/** Texto da confirmação de ativar ou voltar: a pessoa sabe antes o que o Assistente deixa de levar. */
function activationMessage(v: LegalVersion) {
  const when = 'Vale a partir da próxima pergunta, em todos os escritórios.';
  if (!v.leftOut?.length) return when;
  return (
    <>
      <p className="mt-0 mb-2">{when}</p>
      <p className="mt-0 mb-1 font-medium">Com os orçamentos atuais, estas seções ficam de fora:</p>
      <LeftOutList items={v.leftOut} />
    </>
  );
}

/**
 * Super Admin › Assistente › Base jurídica: a base comum a todos os escritórios. Versão ativa, envio de uma versão nova
 * (.md, com pré-visualização antes de salvar), ativação, volta para a anterior e quanto da base vai em cada pergunta.
 * Para o escritório, aparece só como "base jurídica do assistente", com a versão e a data.
 */
export function LegalBaseTab() {
  const q = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api.get<LegalView>(PATH, undefined, { signal }),
  });
  const [viewing, setViewing] = useState<LegalVersion | null>(null);
  if (q.isLoading) return <Skeleton height={220} />;
  if (q.isError || !q.data)
    return (
      <ErrorCard
        title="Não foi possível carregar a base jurídica."
        error={q.error}
        onRetry={() => void q.refetch()}
      />
    );
  const active = q.data.versions.find((v) => v.isActive) ?? null;
  return (
    <div className="grid gap-4">
      <ActiveCard active={active} versions={q.data.versions} onView={setViewing} />
      <UploadCard />
      <VersionsCard versions={q.data.versions} onView={setViewing} />
      <BudgetCard settings={q.data.settings} defaults={q.data.defaults} />
      {viewing && <SectionsModal version={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function ActiveCard({
  active,
  versions,
  onView,
}: {
  active: LegalVersion | null;
  versions: LegalVersion[];
  onView: (v: LegalVersion) => void;
}) {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const previous = active ? versions.find((v) => v.version < active.version) : undefined;
  const rollback = async () => {
    if (
      !previous ||
      !(await confirm({
        title: `Voltar para a versão ${previous.version}?`,
        message: activationMessage(previous),
        confirmLabel: 'Voltar',
      }))
    )
      return;
    setBusy(true);
    try {
      qc.setQueryData(KEY, await api.post<LegalView>(`${PATH}/rollback`, {}));
      toast.success(`Versão ${previous.version} ativa.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="Base jurídica do assistente"
      action={active ? <Badge tone="success">Ativa</Badge> : <Badge tone="warning">Nenhuma ativa</Badge>}
    >
      <FormStack>
        <p className="m-0 text-sm text-muted-foreground">
          Conhecimento jurídico comum a todos os escritórios: o Assistente segue esta base ao redigir e analisar
          peças. As orientações que cada escritório escreve no assistente valem mais que ela.
        </p>
        {active ? (
          <DescriptionList
            items={[
              ['Versão', `${active.version}${active.label ? ` (${active.label})` : ''}`],
              ['Data da base', date(active.baseDate)],
              ['Ativa desde', active.activatedAt ? dateTime(active.activatedAt) : null],
              ['Trechos', num(active.sectionCount)],
              ['Itens "(verificar)"', `${num(active.verifyCount)} em ${num(active.verifySections)} trechos`],
              ['Tamanho', `${num(active.tokens)} tokens (núcleo fixo: ${num(active.coreTokens)})`],
            ]}
          />
        ) : (
          <Banner tone="warning">Sem versão ativa, o Assistente responde sem a base jurídica.</Banner>
        )}
        {!!active?.leftOut?.length && (
          <Banner tone="warning" title="Com os orçamentos atuais, estas seções ficam de fora:">
            <LeftOutList items={active.leftOut} />
          </Banner>
        )}
        <div className="flex flex-wrap gap-2">
          {active && (
            <Button variant="outline" onClick={() => onView(active)}>
              Ver trechos
            </Button>
          )}
          {canWrite && previous && (
            <Button variant="outline" loading={busy} onClick={() => void rollback()}>
              Voltar para a versão {previous.version}
            </Button>
          )}
        </div>
      </FormStack>
    </Card>
  );
}

function UploadCard() {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [baseDate, setBaseDate] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'save' | null>(null);
  if (!canWrite) return null;

  const form = (f: File) => {
    const body = new FormData();
    body.append('file', f);
    if (baseDate) body.append('baseDate', baseDate);
    return body;
  };
  const check = async (f: File) => {
    setBusy('preview');
    try {
      setPreview(await api.upload<Preview>(`${PATH}/preview`, form(f)));
    } catch (e) {
      setPreview(null);
      toast.error(fileErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    if (!file) return;
    setBusy('save');
    try {
      const r = await api.upload<{ version: LegalVersion }>(`${PATH}/versions`, form(file));
      await qc.invalidateQueries({ queryKey: KEY });
      toast.success(`Versão ${r.version.version} salva. Ative-a quando quiser que passe a valer.`);
      setFile(null);
      setPreview(null);
      setBaseDate('');
    } catch (e) {
      toast.error(fileErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title="Enviar nova versão">
      <FormStack>
        <p className="m-0 text-sm text-muted-foreground">
          Arquivo .md com os títulos "# PARTE N" e "## N.N". Confira a pré-visualização antes de salvar. A
          versão salva só passa a valer quando for ativada.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <Button variant="outline" loading={busy === 'preview'} onClick={() => fileRef.current?.click()}>
            {file ? 'Trocar arquivo' : 'Escolher arquivo .md'}
          </Button>
          {file && <span className="text-sm">{file.name}</span>}
          <Field label="Data da base (se o arquivo não trouxer)" htmlFor="legal-base-date">
            <TextInput
              id="legal-base-date"
              type="date"
              value={baseDate}
              onChange={(e) => setBaseDate(e.target.value)}
            />
          </Field>
          {file && (
            <Button variant="outline" loading={busy === 'preview'} onClick={() => void check(file)}>
              Conferir de novo
            </Button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".md,.markdown,text/markdown"
          hidden
          aria-label="Arquivo da base jurídica"
          onChange={(ev) => {
            const f = ev.target.files?.[0] ?? null;
            ev.target.value = '';
            setFile(f);
            setPreview(null);
            if (f) void check(f);
          }}
        />
        {preview && (
          <>
            <DescriptionList
              items={[
                ['Data da base', date(preview.baseDate)],
                ['Trechos', num(preview.sectionCount)],
                [
                  'Itens "(verificar)"',
                  `${num(preview.verifyCount)} em ${num(preview.verifySections)} trechos`,
                ],
                ['Tamanho', `${num(preview.tokens)} tokens (núcleo fixo: ${num(preview.coreTokens)})`],
              ]}
            />
            {preview.sameAsVersion !== null && (
              <Banner tone="warning">Este arquivo já foi enviado: é a versão {preview.sameAsVersion}.</Banner>
            )}
            {preview.warnings.length > 0 && (
              <Banner tone="warning" title="Confira antes de salvar: a base não pode ter dados de pessoas">
                <ul className="m-0 pl-4">
                  {preview.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Banner>
            )}
            <SectionsTable rows={preview.sections} />
            <div>
              <Button
                loading={busy === 'save'}
                disabled={preview.sameAsVersion !== null}
                onClick={() => void save()}
              >
                Salvar como nova versão
              </Button>
            </div>
          </>
        )}
      </FormStack>
    </Card>
  );
}

function SectionsTable({ rows, onOpen }: { rows: SectionRow[]; onOpen?: (r: SectionRow) => void }) {
  return (
    <Table
      caption="Trechos da base"
      rows={rows}
      rowKey={(r) => String(r.position)}
      onRowClick={onOpen}
      columns={[
        {
          key: 'number',
          header: 'Seção',
          width: 110,
          render: (r) => (
            <span>
              {r.number || '—'}
              {r.isCore && (
                <Badge tone="info" className="ml-2">
                  Núcleo
                </Badge>
              )}
            </span>
          ),
        },
        {
          key: 'title',
          header: 'Título',
          render: (r) => (
            <span>
              {r.title}
              <span className="block text-xs text-muted-foreground">{r.excerpt}</span>
            </span>
          ),
        },
        {
          key: 'verify',
          header: '"(verificar)"',
          width: COLUMN_WIDTH.number,
          align: 'right',
          render: (r) => (r.verifyCount > 0 ? <Badge tone="warning">{r.verifyCount}</Badge> : '—'),
        },
        {
          key: 'tokens',
          header: 'Tokens',
          width: COLUMN_WIDTH.number,
          align: 'right',
          render: (r) => num(r.tokens),
        },
      ]}
    />
  );
}

function VersionsCard({ versions, onView }: { versions: LegalVersion[]; onView: (v: LegalVersion) => void }) {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const activate = async (v: LegalVersion) => {
    if (
      !(await confirm({
        title: `Ativar a versão ${v.version}?`,
        message: activationMessage(v),
        confirmLabel: 'Ativar',
      }))
    )
      return;
    setBusy(v.id);
    try {
      qc.setQueryData(KEY, await api.post<LegalView>(`${PATH}/versions/${v.id}/activate`, {}));
      toast.success(`Versão ${v.version} ativa.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card title="Versões">
      <Table
        caption="Versões da base jurídica"
        rows={versions}
        rowKey={(v) => v.id}
        columns={[
          {
            key: 'version',
            header: 'Versão',
            render: (v) => (
              <span>
                {v.version}
                {v.label ? ` (${v.label})` : ''}
                {v.isActive && (
                  <Badge tone="success" className="ml-2">
                    Ativa
                  </Badge>
                )}
              </span>
            ),
          },
          { key: 'date', header: 'Data da base', width: COLUMN_WIDTH.date, render: (v) => date(v.baseDate) },
          {
            key: 'sent',
            header: 'Enviada em',
            width: COLUMN_WIDTH.dateTime,
            render: (v) => dateTime(v.createdAt),
            hideBelow: 'md',
          },
          {
            key: 'sections',
            header: 'Trechos',
            width: COLUMN_WIDTH.number,
            align: 'right',
            render: (v) => num(v.sectionCount),
          },
          {
            key: 'verify',
            header: '"(verificar)"',
            width: COLUMN_WIDTH.number,
            align: 'right',
            render: (v) => num(v.verifyCount),
          },
          {
            key: 'actions',
            header: '',
            align: 'right',
            render: (v) => (
              <span className="inline-flex gap-2">
                <Button size="sm" variant="outline" onClick={() => onView(v)}>
                  Trechos
                </Button>
                {canWrite && !v.isActive && (
                  <Button size="sm" loading={busy === v.id} onClick={() => void activate(v)}>
                    Ativar
                  </Button>
                )}
              </span>
            ),
          },
        ]}
      />
    </Card>
  );
}

function BudgetCard({ settings, defaults }: { settings: LegalSettings; defaults: LegalSettings }) {
  const { canWrite } = useSaPerms();
  const toast = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState(settings);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(settings), [settings]);
  const field = (k: Budget, label: string, hint: string) => (
    <Field label={label} htmlFor={`legal-${k}`} hint={`${hint} Padrão: ${num(defaults[k])}.`}>
      <TextInput
        id={`legal-${k}`}
        inputMode="numeric"
        disabled={!canWrite}
        value={String(draft[k])}
        onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 })}
      />
    </Field>
  );
  const save = async () => {
    setSaving(true);
    try {
      qc.setQueryData(KEY, await api.put<LegalView>(`${PATH}/settings`, draft));
      toast.success('Orçamento da base salvo.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card
      title="Quanto da base vai em cada pergunta"
      action={
        canWrite && (
          <Button loading={saving} onClick={() => void save()}>
            Salvar
          </Button>
        )
      }
    >
      <FormStack>
        <p className="m-0 text-sm text-muted-foreground">
          O núcleo (Partes 0 e 1, seção 5.7 e Anexo D) vai sempre, com cache. Os demais trechos são escolhidos
          pela busca, até o limite de tokens abaixo. Mais tokens custam mais créditos por pergunta.
        </p>
        <div className="grid gap-3 md:grid-cols-3">
          {field('budget', BUDGET_LABEL.budget, 'Tokens de trechos.')}
          {field('deepBudget', BUDGET_LABEL.deepBudget, 'Tokens de trechos.')}
          {field('triageBudget', BUDGET_LABEL.triageBudget, 'Tokens de trechos.')}
        </div>
        <Switch
          checked={draft.deepFull}
          disabled={!canWrite}
          onChange={(v) => setDraft({ ...draft, deepFull: v })}
          label="Na análise profunda, mandar a base inteira (com cache de 1 hora)"
        />
        {draft.deepFull && (
          <Banner tone="warning">
            A base inteira custa cerca de 66 créditos na primeira análise profunda de cada hora e cerca de 5
            nas seguintes. Só compensa com muitas análises profundas por hora.
          </Banner>
        )}
      </FormStack>
    </Card>
  );
}

function SectionsModal({ version, onClose }: { version: LegalVersion; onClose: () => void }) {
  const q = useQuery({
    queryKey: [...KEY, 'sections', version.id],
    queryFn: ({ signal }) =>
      api.get<{ sections: SectionRow[] }>(`${PATH}/versions/${version.id}/sections`, undefined, { signal }),
  });
  const [open, setOpen] = useState<string | null>(null);
  const section = useQuery({
    queryKey: [...KEY, 'section', open],
    enabled: open !== null,
    queryFn: ({ signal }) =>
      api.get<{ number: string; title: string; content: string }>(`${PATH}/sections/${open}`, undefined, {
        signal,
      }),
  });
  return (
    <Modal open onClose={onClose} size="xwide" title={`Trechos da versão ${version.version}`}>
      {q.isLoading ? (
        <Skeleton count={6} />
      ) : q.isError || !q.data ? (
        <ErrorCard error={q.error} onRetry={() => void q.refetch()} />
      ) : open !== null ? (
        <FormStack>
          <div>
            <Button variant="outline" size="sm" onClick={() => setOpen(null)}>
              Voltar à lista
            </Button>
          </div>
          {section.isLoading ? (
            <Skeleton count={8} />
          ) : (
            <pre className="m-0 max-h-[60vh] overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">
              {section.data?.content}
            </pre>
          )}
        </FormStack>
      ) : (
        <SectionsTable rows={q.data.sections} onOpen={(r) => r.id && setOpen(r.id)} />
      )}
    </Modal>
  );
}
