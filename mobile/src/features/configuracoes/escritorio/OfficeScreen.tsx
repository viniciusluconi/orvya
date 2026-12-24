import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { Card, Details } from '@/components/Card';
import { HeaderIcons } from '@/components/Header';
import { SkeletonCards } from '@/components/Loading';
import { ScrollScreen } from '@/components/Screen';
import { QueryView } from '@/components/States';
import { Text } from '@/components/Text';
import { usePerms } from '@/lib/auth';
import { plural } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/lists';
import { adminOnly } from '../adminOnly';
import { useOpenOrCopy } from '../useOpenOrCopy';
import { addressText, documentText, officeQuery, phoneLink, siteLink, type Office } from './office';

const TITLE = 'Dados do escritório';

function OfficeDetails() {
  const perms = usePerms();
  const office = useQuery(officeQuery);
  useRefetchOnFocus(office);
  return (
    <>
      <Stack.Screen
        options={{
          title: TITLE,
          headerRight: () =>
            office.data && !perms.readOnly ? (
              <HeaderIcons
                items={[
                  {
                    icon: 'edit',
                    label: 'Editar',
                    onPress: () => router.push('/configuracoes/escritorio/editar'),
                  },
                ]}
              />
            ) : null,
        }}
      />
      <ScrollScreen grouped onRefresh={office.refetch}>
        <QueryView query={office} loading={<SkeletonCards cards={2} />}>
          {(data) => <OfficeCard office={data} />}
        </QueryView>
      </ScrollScreen>
    </>
  );
}

function OfficeCard({ office }: { office: Office }) {
  return (
    <Card>
      <Details
        items={[
          { label: 'Nome', value: office.name },
          {
            label: 'Email',
            value: office.email && <ExternalLink url={`mailto:${office.email}`} text={office.email} />,
          },
          {
            label: 'Telefone',
            value: office.phone && <ExternalLink url={phoneLink(office.phone)} text={office.phone} />,
          },
          { label: 'Endereço', value: addressText(office.address) },
          {
            label: 'Site',
            value: office.website && <ExternalLink url={siteLink(office.website)} text={office.website} />,
          },
          { label: 'CPF/CNPJ', value: documentText(office) },
          { label: 'CCM', value: office.ccm },
          { label: 'OAB', value: office.oabNumber },
          { label: 'Área de atuação', value: office.practiceAreas?.join(', ') },
          {
            label: 'Prazos no fim do ano',
            value: office.deadlineRecessSuspension ? 'Suspensos de 20/12 a 20/01' : 'Correm normalmente',
          },
          {
            label: 'Atendimento aguardando o cliente',
            value: `Avisar o responsável após ${plural(office.consultationWaitDays, 'dia', 'dias')}`,
          },
        ]}
      />
    </Card>
  );
}

/** Email, telefone e site abrem no aplicativo do iPhone. */
function ExternalLink({ url, text }: { url: string; text: string }) {
  const openOrCopy = useOpenOrCopy();
  return (
    <Text
      tone="primary"
      accessibilityRole="link"
      suppressHighlighting
      onPress={() => void openOrCopy(url, text)}
    >
      {text}
    </Text>
  );
}

export const OfficeScreen = adminOnly(TITLE, OfficeDetails);
