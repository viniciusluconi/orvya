import { SectionAction } from '@/components/SectionAction';
import { usePerms } from '@/lib/auth';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Card } from '@orvya/ui';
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

/** Capa do processo, com os campos preenchidos na ordem da consulta processual dos tribunais. */
export function MatterDataCard({ matter: m, onEdit }: { matter: MatterDetail; onEdit: EditMatterGroup }) {
  const perms = usePerms();
  const lawsuit = m.type === 'LAWSUIT';
  const elapsed = m.status === 'ACTIVE' && m.distributedAt ? elapsedSince(m.distributedAt) : null;
  const main: [string, ReactNode][] = lawsuit
    ? [
        ['Número CNJ', m.cnjFormatted ?? 'Não informado'],
        ['Classe', m.actionType],
        ['Tribunal', m.court ? `${m.court.code} — ${m.court.name}` : null],
        ['Juízo', formatMatterCourt(m) || null],
        ['Instância', instanceLabel(m.instance) || null],
        ['Segredo de justiça', m.judicialSecrecy ? 'Sim' : null],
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
      <dl className={`${fieldGrid} mt-4 border-t border-border pt-4`}>
        {filled(details).map(([label, value]) => (
          <MatterField key={label} label={label}>
            {value}
          </MatterField>
        ))}
      </dl>
    </Card>
  );
}
