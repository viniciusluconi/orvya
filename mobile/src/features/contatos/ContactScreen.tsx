import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { IconButton } from '@/components/Button';
import { HeaderIcons } from '@/components/Header';
import type { MenuAction } from '@/components/Menu';
import { ScrollScreen } from '@/components/Screen';
import { EmptyState, QueryView } from '@/components/States';
import { Page } from '@/components/Surface';
import { Tabs } from '@/components/Tabs';
import { ContactSignaturesPanel } from '@/features/assinaturas/ContactSignaturesPanel';
import { ContactAssistantCard } from '@/features/assistente/cards';
import { useAskAssistant } from '@/features/assistente/open';
import { ContactConsultationsPanel } from '@/features/atendimentos/ContactConsultationsPanel';
import { ContactChargesPanel } from '@/features/cobrancas/ContactChargesPanel';
import { CommentsPanel } from '@/features/comentarios/CommentsPanel';
import { useAddMenu } from '@/features/comum/addActions';
import { useSection } from '@/features/comum/context';
import { DocumentsPanel } from '@/features/documentos/DocumentsPanel';
import { TagsSheet } from '@/features/etiquetas/Tags';
import { HistoryPanel } from '@/features/historico/HistoryPanel';
import { ContactFeesPanel } from '@/features/honorarios/FeesPanel';
import { MessagesPanel } from '@/features/mensagens/MessagesPanel';
import { ContactMattersPanel } from '@/features/processos/ContactMattersPanel';
import { usePerms } from '@/lib/auth';
import { isNotFound } from '@/lib/errors';
import { useRefetchOnFocus } from '@/lib/lists';
import { goBack } from '@/lib/navigation';
import { useRefreshAreas } from '@/lib/refresh';
import { space } from '@/theme';
import { ContactData } from './ContactData';
import { ContactHeader } from './ContactHeader';
import { ContactSkeleton } from './ContactSkeleton';
import { NotificationsPanel } from './NotificationsPanel';
import { useContact, useContactSummary } from './queries';
import { SECTIONS, useSections, type Section } from './sections';
import type { Contact } from './types';
import { useContactActions } from './useContactActions';

/** Ficha do contato: o cadastro e tudo o que está ligado a ele. */
export function ContactScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const contact = useContact(id);
  useRefetchOnFocus(contact);
  return (
    <Page grouped>
      <Stack.Screen options={{ title: contact.data?.name ?? 'Contato' }} />
      {!contact.data && isNotFound(contact.error) ? (
        <EmptyState
          illustration="not-found"
          title="Contato não encontrado"
          description="O contato pode ter sido excluído."
          action={{
            label: 'Voltar para contatos',
            onPress: () => router.dismissTo('/contatos' as Href),
          }}
        />
      ) : (
        <QueryView query={contact} loading={<ContactSkeleton />}>
          {(data) => <ContactDetail contact={data} onRefresh={contact.refetch} />}
        </QueryView>
      )}
    </Page>
  );
}

function ContactDetail({ contact, onRefresh }: { contact: Contact; onRefresh: () => Promise<unknown> }) {
  const perms = usePerms();
  const reference = { id: contact.id, label: contact.name };
  const add = useAddMenu(['MATTER', 'CONSULTATION', 'DOCUMENT', 'HONORARY', 'EXPENSE'], {
    contact: reference,
  });
  const { edit, remove } = useContactActions(contact);
  const refresh = useRefreshAreas();
  const summary = useContactSummary(contact.id);
  const sections = useSections(summary.data?.counts);
  const [asked, open] = useSection(SECTIONS, 'cadastro');
  // Um aviso pode pedir uma seção que a pessoa não vê: abre o cadastro.
  const section = sections.some(({ value }) => value === asked) ? asked : 'cadastro';
  const askAssistant = useAskAssistant();
  const [tagging, setTagging] = useState(false);

  const more: MenuAction[] = [
    askAssistant({ type: 'contact', id: contact.id, label: contact.name }),
    { label: 'Etiquetas', icon: 'tag', hidden: perms.readOnly, onPress: () => setTagging(true) },
    {
      label: 'Excluir contato',
      icon: 'trash-alt',
      destructive: true,
      hidden: !remove,
      onPress: () => {
        void remove?.().then((removed) => {
          if (removed) goBack();
        });
      },
    },
  ];

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <HeaderIcons
              items={[
                { icon: 'plus', label: 'Adicionar ao contato', hidden: !add.available, ...add.button },
                { icon: 'edit', label: 'Editar contato', hidden: !edit, onPress: () => edit?.() },
                {
                  icon: 'ellipsis-h',
                  label: 'Mais ações',
                  hidden: perms.readOnly,
                  menu: { actions: more },
                },
              ]}
            />
          ),
        }}
      />
      <Tabs
        fixed
        items={sections}
        value={section}
        onChange={open}
        trailing={
          <IconButton
            icon="angle-down"
            label="Todas as seções"
            small
            menu={{
              actions: sections.map(({ value, label, count }) => ({
                label: count ? `${label} (${count})` : label,
                selected: value === section,
                onPress: () => open(value),
              })),
            }}
            style={styles.all}
          />
        }
      />
      {section === 'cadastro' ? (
        <ScrollScreen onRefresh={() => Promise.all([onRefresh(), summary.refetch(), refresh('captain')])}>
          <ContactHeader contact={contact} />
          <ContactAssistantCard contactId={contact.id} />
          <ContactData contact={contact} />
        </ScrollScreen>
      ) : (
        <SectionPanel section={section} contact={contact} />
      )}
      <TagsSheet
        open={tagging}
        onClose={() => setTagging(false)}
        entity="CONTACT"
        id={contact.id}
        value={contact.tagIds}
      />
    </>
  );
}

function SectionPanel({ section, contact }: { section: Exclude<Section, 'cadastro'>; contact: Contact }) {
  const reference = { id: contact.id, label: contact.name };
  switch (section) {
    case 'documentos':
      return <DocumentsPanel contact={reference} />;
    case 'atendimentos':
      return <ContactConsultationsPanel contact={reference} />;
    case 'processos':
      return <ContactMattersPanel contact={reference} />;
    case 'despesas':
      return <ContactFeesPanel contact={reference} kind="expenses" />;
    case 'honorarios':
      return <ContactFeesPanel contact={reference} kind="honoraries" />;
    case 'cobrancas':
      return <ContactChargesPanel contactId={contact.id} />;
    case 'notificacoes':
      return <NotificationsPanel contact={contact} />;
    case 'mensagens':
      return <MessagesPanel contact={reference} />;
    case 'comentarios':
      return <CommentsPanel entity="CONTACT" id={contact.id} />;
    case 'assinaturas':
      return <ContactSignaturesPanel contactId={contact.id} />;
    case 'historico':
      return <HistoryPanel entity="CONTACT" id={contact.id} />;
  }
}

const styles = StyleSheet.create({
  // Da borda da cápsula, a mesma folga de cima e de baixo.
  all: { marginRight: space.xs + 2 },
});
