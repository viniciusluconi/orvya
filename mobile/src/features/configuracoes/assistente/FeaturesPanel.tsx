import { useQuery } from '@tanstack/react-query';
import { Card } from '@/components/Card';
import { MenuGroup, SwitchRow } from '@/components/Row';
import { Text } from '@/components/Text';
import { FEATURES, legalBaseQuery, type AssistantAccount, type SaveAccount } from './account';

/** O que o Assistente faz no escritório. Cada chave grava na hora. */
export function FeaturesPanel({
  account,
  save,
  readOnly,
}: {
  account: AssistantAccount;
  save: SaveAccount;
  readOnly: boolean;
}) {
  return (
    <>
      <MenuGroup>
        {FEATURES.map(({ key, label, hint }, index) => (
          <SwitchRow
            key={key}
            label={label}
            description={hint}
            value={account.features[key]}
            disabled={readOnly}
            last={index === FEATURES.length - 1}
            onChange={(value) =>
              void save({ features: { [key]: value } }, `${label}: ${value ? 'ligado' : 'desligado'}.`)
            }
          />
        ))}
      </MenuGroup>
      <Text variant="small" tone="muted">
        Processos em segredo de justiça ficam sempre de fora.
      </Text>
      <LegalBaseCard />
    </>
  );
}

/** A base jurídica do Assistente, comum a todos os escritórios: só a versão e a data. */
function LegalBaseCard() {
  const { data } = useQuery(legalBaseQuery);
  if (!data) return null;
  return (
    <Card title="Base jurídica do assistente" icon="book-open">
      <Text>
        {`O Assistente redige e analisa peças seguindo a base jurídica do assistente, versão ${data.version}, de ${data.baseDate}.`}
      </Text>
    </Card>
  );
}
