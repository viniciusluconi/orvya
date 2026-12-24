import { IconButton } from '@/components/Button';

/** Lápis no título de um bloco. */
export function EditAction({ label, onPress }: { label: string; onPress: () => void }) {
  return <IconButton icon="edit" label={label} small onPress={onPress} />;
}
