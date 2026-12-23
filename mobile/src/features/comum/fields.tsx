import type { StyleProp, ViewStyle } from 'react-native';
import { Avatar } from '@/components/Avatar';
import {
  LookupField,
  MultiLookupField,
  MultiSelectField,
  SelectField,
  type LookupItem,
} from '@/components/Select';
import { useMe } from '@/lib/auth';
import { suggest, useMembers, type SuggestType } from './lookups';

interface FieldBase {
  label: string;
  required?: boolean;
  error?: string | null;
  hint?: string;
  disabled?: boolean;
  placeholder?: string;
  style?: StyleProp<ViewStyle>;
}

/** Pessoas ativas do escritório, com "(eu)" na própria pessoa, como no web. */
export function useMemberOptions() {
  const me = useMe();
  const { active } = useMembers();
  return active.map((member) => ({
    value: member.userId,
    label: member.userId === me.user.id ? `${member.name} (eu)` : member.name,
  }));
}

/** Uma pessoa do escritório. Quem saiu continua com o nome no campo, mas não volta a ser escolhido. */
export function MemberField({
  value,
  onChange,
  clearable,
  clearLabel,
  ...field
}: FieldBase & {
  value: string | null;
  onChange: (userId: string | null) => void;
  clearable?: boolean;
  /** Primeira opção, sem pessoa (ex.: "Sem responsável", "Todos"). */
  clearLabel?: string;
}) {
  const me = useMe();
  const { all } = useMembers();
  const options = useMemberOptions();
  const missing = value && !options.some((option) => option.value === value);
  const former = missing ? all.filter((member) => member.userId === value) : [];
  // A própria pessoa já vem escolhida nos formulários: ela tem nome mesmo antes de a lista chegar.
  const own =
    missing && !former.length && value === me.user.id ? [{ value, label: `${me.user.name} (eu)` }] : [];
  return (
    <SelectField
      {...field}
      value={value}
      onChange={onChange}
      clearable={clearable}
      clearLabel={clearLabel}
      options={[
        ...own,
        ...options,
        ...former.map((member) => ({ value: member.userId, label: member.name, disabled: true })),
      ]}
    />
  );
}

/** Várias pessoas do escritório. */
export function MembersField({
  value,
  onChange,
  ...field
}: FieldBase & { value: string[]; onChange: (userIds: string[]) => void }) {
  return <MultiSelectField {...field} value={value} onChange={onChange} options={useMemberOptions()} />;
}

/** Um registro pesquisado no servidor: processo, contato, cliente, atendimento, tribunal, pasta. */
export function RecordField({
  type,
  extra,
  value,
  onChange,
  ...field
}: FieldBase & {
  type: SuggestType;
  extra?: Record<string, string>;
  value: LookupItem | null;
  onChange: (item: LookupItem | null) => void;
  clearable?: boolean;
  onCreate?: (term: string) => Promise<LookupItem | null>;
  createLabel?: (term: string) => string;
}) {
  return <LookupField {...field} {...suggest(type, extra)} value={value} onChange={onChange} />;
}

/** Vários registros do mesmo tipo. */
export function RecordsField({
  type,
  extra,
  value,
  onChange,
  ...field
}: FieldBase & {
  type: SuggestType;
  extra?: Record<string, string>;
  value: LookupItem[];
  onChange: (items: LookupItem[]) => void;
}) {
  return (
    <MultiLookupField
      {...field}
      {...suggest(type, extra)}
      value={value}
      onChange={onChange}
      leading={
        type === 'contact' || type === 'client'
          ? (item) => <Avatar name={item.label} size={32} tone="soft" />
          : undefined
      }
    />
  );
}
