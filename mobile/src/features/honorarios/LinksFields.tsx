import { MemberField, RecordField } from '@/features/comum/fields';
import type { FeeLink, FeeLinks } from './rules';

/** A quem o honorário ou a despesa se refere: processo ou atendimento, cliente e responsável. */
export function LinksFields({
  values,
  errors,
  onChange,
  linkRequired,
}: {
  values: FeeLinks;
  errors: Record<string, string>;
  onChange: (patch: Partial<FeeLinks>) => void;
  linkRequired?: boolean;
}) {
  return (
    <>
      <RecordField
        type="matter-or-consultation"
        label="Processo ou atendimento"
        placeholder="Encontre processo ou atendimento"
        required={linkRequired}
        value={values.link}
        error={errors.matterId ?? errors.consultationId}
        // A sugestão traz também o tipo do registro, que decide o campo do envio.
        onChange={(item) => onChange({ link: item as FeeLink | null })}
      />
      <RecordField
        type="contact"
        label="Cliente"
        placeholder="Digite o nome do cliente"
        required
        value={values.client}
        error={errors.clientId}
        onChange={(client) => onChange({ client })}
      />
      <MemberField
        label="Responsável"
        placeholder="Digite o nome do responsável"
        required
        value={values.responsibleId}
        error={errors.responsibleId}
        onChange={(responsibleId) => onChange({ responsibleId })}
      />
    </>
  );
}
