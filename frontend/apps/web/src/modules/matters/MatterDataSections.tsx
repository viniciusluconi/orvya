import { useState } from 'react';
import { usePerms, useRefreshMe } from '@/lib/auth';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '@/lib/api';
import { Link } from 'react-router-dom';
import { Avatar, Badge, Button, Card, Dropdown, EmptyState, useToast } from '@orvya/ui';
import { matterPartyPole } from '@orvya/shared';
import { SectionAction } from '@/components/SectionAction';
import { MatterField, type EditMatterGroup } from './MatterDataCard';
import { instanceLabel, type MatterDetail, type MatterParty, type Overview } from './types';
import { docLabel, type ContactDocuments } from '../contacts/types';
import { fieldGrid } from './styles';

export function MatterRelationships({
  data,
  onAdd,
}: {
  data: Overview;
  onAdd: (kind: 'APPEAL' | 'INCIDENT') => void;
}) {
  const m = data.matter;
  const perms = usePerms();
  const instances = data.instances.items;
  const qc = useQueryClient();
  const toast = useToast();
  const refreshMe = useRefreshMe();
  const monitoring = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      enabled
        ? api.post(`/matters/${m.id}/instances/${id}/monitor`)
        : api.del(`/matters/${m.id}/instances/${id}/monitor`),
    onMutate: ({ enabled }) =>
      toast.loading(enabled ? 'Ativando monitoramento…' : 'Desativando monitoramento…'),
    onSuccess: (_, variables, id) => {
      qc.invalidateQueries({ queryKey: ['matters'] });
      refreshMe();
      toast.success(variables.enabled ? 'Monitoramento ativado.' : 'Monitoramento desativado.', { id });
    },
    onError: (error, _v, id) => toast.error(errorMessage(error), { id }),
  });
  const related = (data.attachments.parent ? 1 : 0) + data.attachments.children.length + instances.length;
  return (
    <Card
      title={
        <>
          Processos relacionados
          {related > 0 && (
            <span aria-hidden className="font-normal text-muted-foreground">
              ({related})
            </span>
          )}
        </>
      }
      action={
        m.type === 'LAWSUIT' &&
        m.permissions.canEdit &&
        !perms.readOnly && (
          <Dropdown
            align="end"
            trigger={(p) => <SectionAction icon="plus" label="Adicionar processo relacionado" {...p} />}
            items={[
              { label: 'Recurso', onClick: () => onAdd('APPEAL') },
              { label: 'Desdobramento', onClick: () => onAdd('INCIDENT') },
            ]}
          />
        )
      }
    >
      {!data.attachments.parent && !data.attachments.children.length && !instances.length ? (
        <EmptyState compact illustration="appeals" title="Nenhum processo relacionado" />
      ) : (
        <ul className="m-0 list-none divide-y divide-border p-0">
          {data.attachments.parent && (
            <li className="py-3 first:pt-0 last:pb-0">
              <span className="mb-1 block text-xs text-muted-foreground">Processo principal</span>
              <Link to={`/app/matters/${data.attachments.parent.id}`}>{data.attachments.parent.title}</Link>
            </li>
          )}
          {data.attachments.children.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <span className="block text-xs text-muted-foreground">Apenso</span>
                <Link to={`/app/matters/${c.id}`}>{c.title}</Link>
              </div>
              <Badge tone={c.status === 'ACTIVE' ? 'success' : 'neutral'}>
                {c.status === 'ACTIVE' ? 'Ativo' : 'Encerrado'}
              </Badge>
            </li>
          ))}
          {instances.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-start justify-between gap-2 py-3 first:pt-0 last:pb-0"
            >
              <div className="min-w-0">
                <strong className="text-sm font-normal">
                  {i.kind === 'APPEAL' ? 'Recurso' : 'Desdobramento'} · {instanceLabel(i.instance)}
                </strong>
                <p className="m-0 text-sm text-muted-foreground">
                  {i.cnjNumber || 'Número não informado'}
                  {i.court ? ` · ${i.court.code}` : ''}
                </p>
              </div>
              {/* Coluna lateral estreita: selo e ação curtos; o nome acessível da ação diz o que ela liga ou desliga. */}
              <div className="flex flex-wrap items-center gap-2">
                <Badge>
                  {i.status === 'SUSPENDED'
                    ? 'Suspenso pela cota'
                    : i.isMonitored
                      ? 'Monitorado'
                      : 'Sem monitoramento'}
                </Badge>
                {m.permissions.canEdit &&
                  !perms.readOnly &&
                  (i.isMonitored || m.status === 'ACTIVE') &&
                  i.cnjNumber && (
                    <Button
                      variant="link"
                      size="sm"
                      loading={monitoring.isPending && monitoring.variables?.id === i.id}
                      aria-label={i.isMonitored ? 'Desativar monitoramento' : 'Ativar monitoramento'}
                      disabled={monitoring.isPending}
                      onClick={() => monitoring.mutate({ id: i.id, enabled: !i.isMonitored })}
                    >
                      {i.isMonitored ? 'Desativar' : 'Ativar'}
                    </Button>
                  )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const canEditMatter = (m: MatterDetail, readOnly: boolean) => m.permissions.canEdit && !readOnly;

/** Até quantas partes por qualificação aparecem antes de "Ver todas as partes" (o "Mais" das partes no e-SAJ). */
const PARTIES_PER_ROLE = 4;

/**
 * Partes agrupadas pela qualificação efetiva (Exequente, Executado…), com o CPF/CNPJ ao lado do nome.
 * Os polos continuam definindo a coluna: ativo à esquerda, passivo à direita e os demais depois.
 */
export function MatterPartiesCard({ matter: m, onEdit }: { matter: MatterDetail; onEdit: EditMatterGroup }) {
  const perms = usePerms();
  const [showAll, setShowAll] = useState(false);
  const contactIds = [...new Set(m.parties.map((p) => p.contactId))];
  // Uma única consulta traz os documentos de todas as partes.
  const contacts = useQuery({
    queryKey: ['contacts', 'documents', contactIds],
    queryFn: ({ signal }) =>
      api.get<{ items: { id: string; documents: ContactDocuments | null }[] }>(
        '/contacts',
        { ids: contactIds.join(','), limit: 200 },
        { signal },
      ),
    enabled: contactIds.length > 0,
    staleTime: 60_000,
  });
  const documentOf = new Map((contacts.data?.items ?? []).map((c) => [c.id, docLabel(c.documents)]));
  const poles = (['ACTIVE', 'PASSIVE', null] as const)
    .map((pole) => {
      const roles = new Map<string, MatterParty[]>();
      // Polo gravado no cadastro; registros antigos seguem a qualificação. Terceiros ficam com os sem polo.
      const poleOf = (p: MatterParty) =>
        p.pole === 'THIRD' ? null : (p.pole ?? matterPartyPole(p.roleName));
      for (const party of m.parties.filter((p) => poleOf(p) === pole)) {
        const role = party.roleName?.trim() || 'Sem qualificação';
        roles.set(role, [...(roles.get(role) ?? []), party]);
      }
      return { pole, roles: [...roles] };
    })
    .filter(({ roles }) => roles.length > 0);
  const truncated = poles.some(({ roles }) => roles.some(([, parties]) => parties.length > PARTIES_PER_ROLE));
  return (
    <Card
      title="Partes e envolvidos"
      action={
        canEditMatter(m, perms.readOnly) && (
          <SectionAction label="Editar partes e envolvidos" onClick={() => onEdit('parties')} />
        )
      }
    >
      {!m.parties.length ? (
        <EmptyState compact illustration="contacts" title="Nenhuma parte cadastrada" />
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          {poles.map(({ pole, roles }) => (
            <div key={pole ?? 'other'} className="min-w-0 space-y-5">
              {roles.map(([role, parties]) => (
                <section key={role} className="min-w-0">
                  <h3 className="mt-0 mb-1.5 text-sm">
                    {role}
                    {parties.length > PARTIES_PER_ROLE && (
                      <span className="font-normal text-muted-foreground"> ({parties.length})</span>
                    )}
                  </h3>
                  <ul className="m-0 list-none space-y-3 p-0">
                    {(showAll ? parties : parties.slice(0, PARTIES_PER_ROLE)).map((p) => {
                      const document = documentOf.get(p.contactId);
                      return (
                        <li key={p.id} className="min-w-0">
                          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                            {/* Nome da parte no azul dos links, sublinhado só no hover (desde 26/11/2026), também nos
                                terceiros interessados e demais sem polo (até 02/12/2026 eram selos com moldura). */}
                            <Link
                              to={`/app/contacts/${p.contactId}`}
                              className="inline-link max-w-full text-primary-text no-underline [overflow-wrap:anywhere] hover:underline"
                            >
                              {p.contactName}
                            </Link>
                            {p.isMainClient ? (
                              <Badge tone="primary">Cliente principal</Badge>
                            ) : (
                              p.isClient && <Badge>Cliente</Badge>
                            )}
                          </span>
                          {/* Documento logo abaixo do nome, sem espaçamento entre os dois. */}
                          {document && (
                            <span className="block text-sm text-muted-foreground tabular-nums">
                              {document}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          ))}
        </div>
      )}
      {truncated && (
        <Button
          variant="link"
          size="sm"
          className="mt-4 h-auto p-0"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll ? 'Mostrar menos partes' : `Ver todas as partes (${m.parties.length})`}
        </Button>
      )}
    </Card>
  );
}

/** Assunto (no extrajudicial, a descrição) e observações do escritório, por extenso e com o botão de editar. */
export function MatterNotesCard({ matter: m, onEdit }: { matter: MatterDetail; onEdit: EditMatterGroup }) {
  const perms = usePerms();
  const isCase = m.type === 'CASE';
  return (
    <Card
      title={isCase ? 'Descrição e observações' : 'Assunto e observações'}
      action={
        canEditMatter(m, perms.readOnly) && (
          <SectionAction
            label={isCase ? 'Editar descrição e observações' : 'Editar assunto e observações'}
            onClick={() => onEdit('notes')}
          />
        )
      }
    >
      <dl className={fieldGrid}>
        <MatterField label={isCase ? 'Descrição' : 'Assunto'} wide>
          <span className="whitespace-pre-wrap">{m.subject || 'Não informado'}</span>
        </MatterField>
        <MatterField label="Observações" wide>
          <span className="whitespace-pre-wrap">{m.notes || 'Nenhuma observação registrada'}</span>
        </MatterField>
      </dl>
    </Card>
  );
}

export function MatterAccessCard({ matter: m, onEdit }: { matter: MatterDetail; onEdit: EditMatterGroup }) {
  const perms = usePerms();
  return (
    <Card
      title="Responsável e acesso"
      action={
        canEditMatter(m, perms.readOnly) && (
          <SectionAction label="Editar responsável e acesso" onClick={() => onEdit('access')} />
        )
      }
    >
      <dl className={fieldGrid}>
        <MatterField label="Responsável">
          <span className="flex items-center gap-2">
            <Avatar
              name={m.responsibleTeam?.name ?? m.responsibleName ?? 'Responsável'}
              size="sm"
              decorative
            />
            {m.responsibleTeam?.name ?? m.responsibleName ?? 'Não informado'}
          </span>
        </MatterField>
        <MatterField label="Quem pode visualizar">
          {m.visibility === 'PUBLIC'
            ? 'Todos do escritório'
            : m.visibility === 'TEAM'
              ? `Equipe: ${m.team?.name ?? 'Não informada'}`
              : 'Acesso privado'}
        </MatterField>
      </dl>
    </Card>
  );
}
