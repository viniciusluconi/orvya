import { onlyDigits } from '@orvya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, ButtonRow } from '@/components/Button';
import { Card } from '@/components/Card';
import { PickerField } from '@/components/Field';
import { LookupSheet, type LookupItem } from '@/components/Select';
import { Text } from '@/components/Text';
import { useToast } from '@/components/Toast';
import { openForm } from '@/features/comum/context';
import { suggest } from '@/features/comum/lookups';
import { api, ApiError } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { haptics } from '@/lib/haptics';
import { useRefreshAreas } from '@/lib/refresh';
import { space } from '@/theme';
import { detailKey } from './queries';
import { isTaken, matterTitle, processNumber, publicationError, publicationName } from './rules';
import type { MatterRef, PublicationDetail } from './types';

const PLACEHOLDER = 'Encontre pelo título ou número';

/**
 * Processo da publicação. Vinculada, mostra o processo e deixa trocar; sem vínculo, sugere o de mesmo número, deixa
 * escolher outro ou cadastrar. Vincular não conclui: a publicação continua na mesma situação.
 */
export function PublicationMatterCard({ publication: p }: { publication: PublicationDetail }) {
  const perms = usePerms();
  const client = useQueryClient();
  const refresh = useRefreshAreas();
  const toast = useToast();
  const [changing, setChanging] = useState(false);
  const [searching, setSearching] = useState(false);
  const [choice, setChoice] = useState<LookupItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linking, setLinking] = useState(false);
  const canLink = p.status !== 'ASSIGNED' && !perms.readOnly;
  const suggestion = !p.matter && p.status !== 'ASSIGNED' ? p.matterSuggestion : null;
  const current = p.matter ?? suggestion;
  const choosing = canLink && (changing || !current);
  const number = processNumber(p);

  const link = async (matterId: string) => {
    if (linking) return;
    setLinking(true);
    setError(null);
    const notice = toast.loading('Vinculando a publicação ao processo…');
    try {
      const updated = await api.post<PublicationDetail>(`/publications/${p.id}/link`, { matterId });
      client.setQueryData(detailKey(p.id), updated);
      toast.success(
        updated.matter
          ? `Publicação vinculada ao processo ${updated.matter.label}.`
          : 'Publicação vinculada ao processo.',
        { id: notice },
      );
      setChanging(false);
      setChoice(null);
      void refresh('publications');
    } catch (problem) {
      const reason = problem instanceof ApiError ? problem.fieldErrors.matterId : undefined;
      // Com o campo à vista, o motivo fica nele; no vínculo com um toque, só o aviso pode dizê-lo.
      if (reason && choosing) {
        setError(reason);
        toast.dismiss(notice);
        haptics.error();
      } else toast.error(publicationError(problem), { id: notice });
      if (isTaken(problem)) void refresh('publications');
    } finally {
      setLinking(false);
    }
  };

  const change = () => {
    setChanging(true);
    setSearching(true);
  };

  return (
    <Card
      title="Processo"
      action={
        canLink &&
        p.matter &&
        !changing && <Button title="Trocar" variant="neutral" size="sm" disabled={linking} onPress={change} />
      }
    >
      <View style={styles.content}>
        {current && !changing && <MatterLink matter={current} />}
        {p.matter && !changing && (
          <Text tone="muted">
            {'A publicação está vinculada ao processo. '}
            <Text
              tone="primary"
              accessibilityRole="link"
              onPress={() => router.push(`/processos/${p.matter?.id}?secao=publicacoes` as Href)}
            >
              Ver publicações do processo
            </Text>
          </Text>
        )}
        {suggestion && canLink && !changing && (
          <ButtonRow>
            <Button
              title="Vincular a este processo"
              size="sm"
              loading={linking}
              onPress={() => void link(suggestion.id)}
            />
            <Button title="Escolher outro" variant="neutral" size="sm" disabled={linking} onPress={change} />
          </ButtonRow>
        )}
        {!current && !choosing && (
          <Text tone="muted">
            {p.status === 'ASSIGNED'
              ? 'Concluída sem processo vinculado.'
              : 'Esta publicação não está vinculada a um processo.'}
          </Text>
        )}
        {choosing && (
          <>
            {!current && (
              <Text tone="muted">
                Vincule a publicação ao processo dela para ela aparecer entre as publicações do processo.
              </Text>
            )}
            <PickerField
              label={p.matter ? 'Novo processo' : 'Processo'}
              value={choice?.label}
              placeholder={PLACEHOLDER}
              icon="search"
              error={error}
              disabled={linking}
              onPress={() => setSearching(true)}
              onClear={() => setChoice(null)}
            />
            <ButtonRow>
              <Button
                title="Vincular"
                size="sm"
                loading={linking}
                disabled={!choice}
                onPress={() => choice && void link(choice.id)}
              />
              {current && (
                <Button
                  title="Cancelar"
                  variant="neutral"
                  size="sm"
                  disabled={linking}
                  onPress={() => {
                    setChanging(false);
                    setChoice(null);
                    setError(null);
                  }}
                />
              )}
            </ButtonRow>
            {!current && !!number && (
              <Text tone="muted">
                {`Nenhum processo cadastrado com o número ${number}. `}
                <Text
                  tone="primary"
                  accessibilityRole="link"
                  onPress={() =>
                    openForm(
                      '/processos/novo',
                      { publication: { id: p.id, label: publicationName(p) } },
                      { cnj: onlyDigits(p.cnjNumber ?? '') },
                    )
                  }
                >
                  Cadastrar processo
                </Text>
              </Text>
            )}
          </>
        )}
      </View>
      <LookupSheet
        {...suggest('matter')}
        open={searching}
        onClose={() => setSearching(false)}
        title={p.matter ? 'Novo processo' : 'Processo'}
        selectedIds={choice ? [choice.id] : []}
        onSelect={(item) => {
          setChoice(item);
          setError(null);
        }}
      />
    </Card>
  );
}

/** Nome completo do processo, que abre o processo. */
function MatterLink({ matter }: { matter: MatterRef }) {
  return (
    <Text
      tone="primary"
      accessibilityRole="link"
      onPress={() => router.push(`/processos/${matter.id}` as Href)}
    >
      {matterTitle(matter)}
    </Text>
  );
}

const styles = StyleSheet.create({ content: { gap: space.md } });
