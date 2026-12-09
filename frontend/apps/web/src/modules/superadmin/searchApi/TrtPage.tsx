import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { searchApiTrtUpdateSchema } from '@orvya/shared';
import { Card, EmptyState, Switch, Table, useToast, type Column, COLUMN_WIDTH } from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { useQueryFilters, useSaPerms } from '../ui';
import {
  API_BASE,
  BASE,
  CourtSwitch,
  CourtTestButton,
  KEY,
  PeriodSelect,
  QueryState,
  SettingsForm,
  StateDot,
  courtState,
  useData,
  when,
  type FormField,
  type Period,
  type Test,
} from './common';

type Row = {
  court: string;
  slug: string;
  acronym: string;
  name: string;
  enabled: boolean;
  /** Consultado só pelo JUS.BR: sem PJe do regional, sem login e sem CAPTCHA. */
  jusbrOnly: boolean;
  status: string;
  message: string;
  success: number;
  notFound: number;
  errors: number;
  total: number;
  lastQueryAt: string | null;
  lastTest: Test;
};
type Overview = {
  configured: boolean;
  settings: Record<string, unknown> & { enabled: boolean; useAccount: boolean; captchaAuto: boolean };
  captchaApproved: boolean;
  captchaReady: boolean;
  account: {
    configured: boolean;
    enabled: boolean;
    loggedIn: boolean;
    refused: string | null;
    ssoSince: string | null;
  };
  summary: { working: number; problem: number; disabled: number; unverified: number };
  courts: Row[];
};

const number = (value: number) => value.toLocaleString('pt-BR');
/** "Tribunal Regional do Trabalho da 4ª Região (RS)" → "4ª Região (RS)". */
const region = (name: string) => name.replace(/^Tribunal Regional do Trabalho d[ao] /, '');

/** Fonte de um regional: o PJe do TRT (com o JUS.BR como reserva) ou só o JUS.BR. */
function RowSource({ row }: { row: Row }) {
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: (jusbrOnly: boolean) => api.put(`${API_BASE}/courts/${row.slug}`, { jusbrOnly }),
    onSuccess: (_r, jusbrOnly) => {
      toast.success(`${row.acronym}: ${jusbrOnly ? 'só pelo JUS.BR' : 'pelo PJe do TRT'}.`);
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Switch
      checked={m.isPending ? !!m.variables : row.jusbrOnly}
      disabled={m.isPending}
      onChange={(value) => m.mutate(value)}
      label={<span className="sr-only">Consultar o {row.acronym} só pelo JUS.BR</span>}
    />
  );
}

/**
 * TRTs (PJe-JT): uma configuração para os 24 regionais, com o login pelo PDPJ usando a conta do JUS.BR (mesmo certificado,
 * TOTP e sessão do SSO), o CAPTCHA como reserva opcional e a tabela compacta com o interruptor e o teste de cada TRT.
 * Ordem da consulta: logada (sem CAPTCHA) → pública com CAPTCHA, se ligado → JUS.BR/DJEN. Regional com "Só JUS.BR"
 * (os que recusam o IP da produção) fica ligado no painel, mas vai direto ao JUS.BR/DJEN.
 */
export default function TrtPage() {
  const f = useQueryFilters({ period: '7d' });
  const period = (['24h', '7d', '30d', 'all'].includes(f.values.period) ? f.values.period : '7d') as Period;
  const perms = useSaPerms();
  const q = useData<Overview>('/trts', { period });
  const d = q.data;
  const account = d?.account;
  const fields: FormField[] = [
    { name: 'enabled', label: 'Consultar os TRTs (interruptor geral)', type: 'checkbox' },
    {
      name: 'useAccount',
      label: 'Entrar no PJe-JT com a conta do JUS.BR (PDPJ: certificado + TOTP, sem CAPTCHA)',
      type: 'checkbox',
    },
    {
      name: 'captchaAuto',
      label: 'Se o login falhar, tentar a consulta pública com CAPTCHA (2Captcha)',
      type: 'checkbox',
    },
    ...(!d?.captchaApproved
      ? [
          {
            name: 'captchaTermsAccepted',
            label:
              'Aprovo os termos do portal e as condições da Res. CNJ 185/2013 para resolver CAPTCHA automaticamente no PJe-JT.',
            type: 'checkbox' as const,
            show: (v: Record<string, unknown>) => v.captchaAuto === true,
          },
        ]
      : []),
    {
      name: 'captchaTokenReuse',
      label: 'Reaproveitar o token de CAPTCHA aceito',
      type: 'checkbox',
      show: (v) => v.captchaAuto === true,
    },
    {
      name: 'captchaTokenMaxUses',
      label: 'Máximo de usos do token',
      type: 'number',
      show: (v) => v.captchaAuto === true && v.captchaTokenReuse === true,
    },
    { name: 'appellate', label: 'Consultar também o 2º grau', type: 'checkbox' },
    { name: 'dailyLimit', label: 'Limite diário por TRT', type: 'number', hint: '0 = sem teto adicional.' },
    { name: 'intervalSeconds', label: 'Intervalo mínimo por TRT (segundos)', type: 'number' },
    { name: 'concurrency', label: 'Consultas simultâneas por TRT', type: 'number' },
  ];
  const columns: Column<Row>[] = [
    {
      key: 'court',
      header: 'TRT',
      render: (r) => (
        <Link to={`${BASE}/tribunais/${r.slug}`} className="text-foreground no-underline hover:underline">
          <span className="font-medium">{r.acronym}</span>{' '}
          <span className="text-muted-foreground">{region(r.name)}</span>
        </Link>
      ),
    },
    // Sem permissão de escrita, a fonte em texto (quem escreve vê o interruptor "Só JUS.BR").
    ...(!perms.canWrite
      ? [
          {
            key: 'source',
            header: 'Fonte',
            hideBelow: 'md' as const,
            render: (r: Row) => (
              <span className="whitespace-nowrap text-muted-foreground">
                {r.jusbrOnly ? 'Só JUS.BR' : 'PJe do TRT'}
              </span>
            ),
          },
        ]
      : []),
    {
      key: 'status',
      header: 'Situação',
      width: COLUMN_WIDTH.status,
      render: (r) => <StateDot state={courtState(r.status)} title={r.message} />,
    },
    {
      key: 'success',
      header: 'Sucesso',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => number(r.success),
    },
    {
      key: 'errors',
      header: 'Erros',
      width: COLUMN_WIDTH.number,
      align: 'right',
      render: (r) => <span className={r.errors ? 'text-destructive' : undefined}>{number(r.errors)}</span>,
    },
    {
      key: 'test',
      header: 'Último teste',
      hideBelow: 'lg',
      render: (r) =>
        r.lastTest ? (
          <span
            className={r.lastTest.ok ? 'text-muted-foreground' : 'text-destructive'}
            title={r.lastTest.message}
          >
            {when(r.lastTest.at)}
          </span>
        ) : (
          <span className="text-muted-foreground">Nunca testado</span>
        ),
    },
    {
      key: 'last',
      header: 'Última consulta',
      width: COLUMN_WIDTH.dateTime,
      hideBelow: 'xl',
      render: (r) => <span className="whitespace-nowrap">{when(r.lastQueryAt)}</span>,
    },
    ...(perms.canWrite
      ? [
          {
            key: 'run',
            header: <span className="sr-only">Testar</span>,
            label: 'Testar',
            width: 96,
            render: (r: Row) => <CourtTestButton slug={r.slug} acronym={r.acronym} />,
          },
          { key: 'jusbrOnly', header: 'Só JUS.BR', width: 96, render: (r: Row) => <RowSource row={r} /> },
          {
            key: 'enabled',
            header: 'Ligado',
            width: 80,
            render: (r: Row) => (
              <CourtSwitch
                slug={r.slug}
                acronym={r.acronym}
                enabled={r.enabled}
                disabled={!d?.settings.enabled}
              />
            ),
          },
        ]
      : []),
  ];
  const login = !account
    ? '—'
    : !account.configured
      ? 'Conta do JUS.BR não configurada'
      : account.refused
        ? 'Login suspenso na conta do JUS.BR (veja a aba JUS.BR)'
        : account.ssoSince
          ? `Sessão do SSO aberta em ${when(account.ssoSince)}`
          : 'Sem sessão guardada: a primeira consulta faz o login';
  return (
    <QueryState query={q}>
      {d && (
        <>
          <Card
            title="TRTs (PJe-JT)"
            meta="Login único pelo PDPJ para os 24 regionais"
            action={<PeriodSelect value={period} onChange={(value) => f.set({ period: value })} />}
            rows={[
              [
                'Ordem da consulta',
                d.settings.useAccount
                  ? `Logada (sem CAPTCHA) → ${d.settings.captchaAuto ? 'pública com CAPTCHA → ' : ''}JUS.BR/DJEN`
                  : `${d.settings.captchaAuto ? 'Pública com CAPTCHA' : 'Pública (sem CAPTCHA, só dados básicos)'} → JUS.BR/DJEN`,
              ],
              [
                'Acesso',
                <span
                  key="a"
                  className={account?.refused || !account?.configured ? 'text-destructive' : undefined}
                >
                  {login}
                </span>,
              ],
              [
                'Situação dos regionais',
                `${number(d.summary.working)} funcionando · ${number(d.summary.problem)} com problema · ${number(d.summary.disabled)} desativados · ${number(d.summary.unverified)} não verificados`,
              ],
              ...(d.settings.captchaAuto && !d.captchaReady
                ? [
                    [
                      'CAPTCHA',
                      <span key="c" className="text-destructive">
                        2Captcha desligado ou sem chave
                      </span>,
                    ] as [ReactNode, ReactNode],
                  ]
                : []),
            ]}
          />
          <Card title="Configuração dos TRTs">
            <SettingsForm
              path="/trts"
              schema={searchApiTrtUpdateSchema}
              values={{ ...d.settings, captchaTermsAccepted: false }}
              fields={fields}
            />
          </Card>
          <Card title="Regionais" flush>
            <Table
              caption="TRTs"
              columns={columns}
              rows={d.courts}
              rowKey={(r) => r.court}
              empty={<EmptyState compact title="Nenhum TRT encontrado" />}
            />
          </Card>
        </>
      )}
    </QueryState>
  );
}
