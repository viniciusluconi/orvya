import { MentionInput } from '@orvya/ui';
import { useMembers } from '@/lib/lookups';

/** Barra de comentário: Enter ou o botão de texto enviam, e Shift+Enter quebra a linha. */
export function CommentInput({ value, onChange, onSubmit, sending }: { value: string; onChange: (text: string, mentions: string[]) => void; onSubmit: () => void; sending?: boolean }) {
  const members = useMembers();
  return <MentionInput textSubmit submitLabel="Adicionar comentário" value={value} onChange={onChange} onSubmit={onSubmit} submitting={sending} loading={members.isLoading} failed={members.isError} options={members.members.filter((member) => member.status === 'ACTIVE').map((member) => ({ id: member.userId, label: member.name, sublabel: member.email }))} />;
}
