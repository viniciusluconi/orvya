import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { IconButton } from '@/components/Button';
import type { MenuContent } from '@/components/Menu';
import { Row } from '@/components/Row';
import { ListHeader, PagedList } from '@/components/Screen';
import { EmptyState } from '@/components/States';
import { Text } from '@/components/Text';
import { addActions } from '@/features/comum/addActions';
import type { RecordContext } from '@/features/comum/context';
import { contextOf } from '@/features/processos/links';
import { useMatterOverview } from '@/features/processos/queries';
import { api } from '@/lib/api';
import { usePerms } from '@/lib/auth';
import { htmlToLines } from '@/lib/html';
import { useCursorList, type CursorPage } from '@/lib/lists';
import { size, space } from '@/theme';
import { useCanSeePublications } from './access';
import { originNote, publicationDate, publicationHref, publicationName, publicationsCount } from './rules';

/** Publicação como o processo a guarda: o texto já em HTML e, em `sourceKey`, de qual publicação ele veio. */
interface MatterPublication {
  id: string;
  sourceKey: string | null;
  /** A data da publicação, como `publishedAt`. */
  occurredAt: string;
  /** Um parágrafo "Publicação — DIÁRIO" e, nos seguintes, o texto. */
  contentHtml: string;
}

const SOURCE = 'publication:';
const HEADING = /^Publicação(?: — (.+))?$/;
/** A partir daqui o texto passa das quatro linhas da lista. */
const LONG = 170;

/** Publicações de um processo. Ocupa a área que recebe e rola sozinho. */
export function MatterPublicationsPanel({ matterId }: { matterId: string }) {
  // Já carregado pela tela do processo: daqui sai só o que preenche o formulário das atividades.
  const matter = useMatterOverview(matterId, false).data?.matter;
  const list = useCursorList<MatterPublication>({
    queryKey: ['matters', matterId, 'publications'],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<MatterPublication>>(
        `/matters/${matterId}/movements`,
        { source: 'PUBLICATION', limit: 30, cursor },
        { signal },
      ),
  });
  return (
    <PagedList
      list={list}
      header={
        list.total ? (
          <ListHeader>
            <Text tone="muted">{publicationsCount(list.total)}</Text>
          </ListHeader>
        ) : undefined
      }
      renderItem={(item) => (
        <MatterPublicationRow
          item={item}
          context={matter ? contextOf(matter) : { matter: { id: matterId, label: '' } }}
        />
      )}
      empty={<EmptyState illustration="history" title="Nenhuma publicação vinculada" />}
    />
  );
}

/** O toque abre a publicação; para quem só vê o processo, mostra o texto inteiro ali mesmo. */
function MatterPublicationRow({ item, context }: { item: MatterPublication; context: RecordContext }) {
  const perms = usePerms();
  const canSee = useCanSeePublications();
  const [open, setOpen] = useState(false);
  const lines = htmlToLines(item.contentHtml);
  const heading = HEADING.exec(lines[0] ?? '');
  const journal = heading?.[1] ?? null;
  const body = (heading ? lines.slice(1) : lines).join('\n');
  const origin = { publishedAt: item.occurredAt, journal };
  const id = canSee && item.sourceKey?.startsWith(SOURCE) ? item.sourceKey.slice(SOURCE.length) : null;
  const create = addActions(
    perms,
    ['DEADLINE', 'HEARING', 'TASK'],
    { ...context, publication: id ? { id, label: publicationName(origin) } : null },
    { descricao: originNote(origin) },
  );
  // Com um item só, o título ainda diz o que vai ser criado.
  const menu: MenuContent = { title: 'Criar atividade a partir da publicação', actions: create };
  const folds = !id && body.length > LONG;
  return (
    <View>
      <Row
        onPress={
          id ? () => router.push(publicationHref(id)) : folds ? () => setOpen((value) => !value) : undefined
        }
        accessibilityLabel={[`Publicação de ${publicationDate(origin)}`, journal, body]
          .filter(Boolean)
          .join(', ')}
        menu={create.length ? menu : undefined}
        trailing={create.length > 0 && <View style={styles.space} />}
      >
        <View style={styles.line}>
          <Text>{publicationDate(origin)}</Text>
          {!!journal && <Text tone="muted">{journal}</Text>}
        </View>
        <Text tone="muted" numberOfLines={open ? undefined : 4}>
          {body}
        </Text>
        {folds && (
          <Text variant="small" tone="primary">
            {open ? 'Ler menos' : 'Ler mais'}
          </Text>
        )}
      </Row>
      {create.length > 0 && (
        <IconButton
          icon="list-plus"
          label="Criar atividade a partir da publicação"
          small
          menu={menu}
          style={styles.create}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm },
  // O botão fica por cima deste espaço, e não dentro da linha, para o VoiceOver alcançar os dois.
  space: { width: size.small },
  create: { position: 'absolute', top: space.sm - 2, right: space.lg },
});
