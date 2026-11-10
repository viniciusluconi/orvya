import { usePerms } from '@/lib/auth';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Card, Button, Icon } from '@orvya/ui';
import { formatBRL, formatMatterCourt, MATTER_TYPE_LABEL } from '@orvya/shared';
import { date, todayIso } from '@/lib/format';
import { fieldGrid } from './styles';
import { instanceLabel, type MatterDetail } from './types';
import type { MatterEditGroup } from './matterEditing';

export function MatterField({
  label,
  children,
  wide,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={wide ? 'col-span-full' : undefined}>
      <dt>{label}</dt>
      <dd>{children ?? 'Não informado'}</dd>
    </div>
  );
}
export type EditMatterGroup = (group: MatterEditGroup) => void;

/** Ação dos cards: texto curto ("Editar"/"Adicionar"); o nome completo fica no rótulo acessível e na dica. */
/** Ação de adicionar dentro das abas, no mesmo estilo de "Editar". Aceita as props do gatilho de um Dropdown. */
export function AddAction({ children, ...props }: ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="sm" icon={<Icon name="add" size={16} />} {...props}>{children}</Button>;
}

export function SectionAction({
  label,
  onClick,
  icon = 'edit',
  children = 'Editar',
}: {
  label: string;
  onClick: () => void;
  icon?: 'edit' | 'add';
  children?: ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      icon={<Icon name={icon} size={16} />}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** Tempo desde a distribuição ("há 9 anos e 2 meses"), como o "dias em tramitação" do Projudi. */
function elapsedSince(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = todayIso().split('-').map(Number);
  let months = (ty - y) * 12 + (tm - m) - (td < d ? 1 : 0);
  if (months < 0) return null;
  if (months === 0) return 'há menos de 1 mês';
  const years = Math.floor(months / 12);
  months %= 12;
  const parts = [
    years ? `${years} ${years === 1 ? 'ano' : 'anos'}` : '',
    months ? `${months} ${months === 1 ? 'mês' : 'meses'}` : '',
  ].filter(Boolean);
  return `há ${parts.join(' e ')}`;
}

const DETAILS_KEY = 'orvya:matter-details-open';
function readDetailsOpen() {
  try {
    return localStorage.getItem(DETAILS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Capa do processo, na ordem da consulta processual dos tribunais. Campos vazios ficam ocultos e os
 * secundários (tipo, ficha, valor da causa, origem do cadastro) ficam em "Mais detalhes", que lembra
 * a última escolha, como o "Mais" do e-SAJ e as informações adicionais do eproc.
 */
export function MatterDataCard({ matter: m, onEdit }: { matter: MatterDetail; onEdit: EditMatterGroup }) {
  const perms = usePerms();
  const detailsId = useId();
  const [open, setOpen] = useState(readDetailsOpen);
  const lawsuit = m.type === 'LAWSUIT';
  const elapsed = m.status === 'ACTIVE' && m.distributedAt ? elapsedSince(m.distributedAt) : null;
  const main: [string, ReactNode][] = lawsuit
    ? [
        ['Número CNJ', m.cnjFormatted ?? 'Não informado'],
        ['Ação', m.actionType],
        ['Tribunal', m.court ? `${m.court.code} — ${m.court.name}` : null],
        ['Juízo', formatMatterCourt(m) || null],
        ['Instância', instanceLabel(m.instance) || null],
        [
          'Distribuição',
          m.distributedAt ? (
            <>
              {date(m.distributedAt)}
              {elapsed && <span className="text-muted-foreground"> ({elapsed})</span>}
            </>
          ) : null,
        ],
      ]
    : [
        ['Tipo', MATTER_TYPE_LABEL[m.type]],
        ['Ficha', m.recordNumber],
      ];
  const details: [string, ReactNode][] = [
    ...(lawsuit
      ? ([
          ['Tipo', MATTER_TYPE_LABEL[m.type]],
          ['Ficha', m.recordNumber],
          ['Valor da causa', m.claimValue === null ? null : formatBRL(m.claimValue)],
          [
            'Consulta no tribunal',
            m.tribunalUrl ? (
              <a href={m.tribunalUrl} target="_blank" rel="noopener noreferrer">
                Abrir no tribunal
              </a>
            ) : null,
          ],
        ] as [string, ReactNode][])
      : []),
    ['Criado em', date(m.createdAt) || null],
    ['Criado por', m.createdByName],
    [
      'Atendimento de origem',
      m.fromConsultation ? (
        <Link to={`/app/consultations/${m.fromConsultation.id}`}>{m.fromConsultation.subject}</Link>
      ) : null,
    ],
  ];
  const filled = (fields: [string, ReactNode][]) =>
    fields.filter(([, value]) => value !== null && value !== undefined && value !== '');
  const toggle = () => {
    setOpen((current) => {
      try {
        localStorage.setItem(DETAILS_KEY, current ? '0' : '1');
      } catch {
        /* storage indisponível: vale só nesta visita */
      }
      return !current;
    });
  };
  return (
    <Card
      title="Dados processuais"
      action={
        m.permissions.canEdit &&
        !perms.readOnly && <SectionAction label="Editar dados processuais" onClick={() => onEdit('process')} />
      }
    >
      <dl className={fieldGrid}>
        {filled(main).map(([label, value]) => (
          <MatterField key={label} label={label}>
            {value}
          </MatterField>
        ))}
      </dl>
      {open && (
        <dl id={detailsId} className={`${fieldGrid} mt-4 border-t border-border pt-4`}>
          {filled(details).map(([label, value]) => (
            <MatterField key={label} label={label}>
              {value}
            </MatterField>
          ))}
        </dl>
      )}
      <Button
        variant="link"
        size="sm"
        className="mt-3 h-auto p-0"
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        iconRight={<Icon name={open ? 'keyboard_arrow_up' : 'keyboard_arrow_down'} size={16} />}
        onClick={toggle}
      >
        {open ? 'Menos detalhes' : 'Mais detalhes'}
      </Button>
    </Card>
  );
}
