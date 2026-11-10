import { MentionInput } from '@orvya/ui';
import { useMembers } from '@/lib/lookups';

export function CommentInput({ value, onChange, disabled }: { value: string; onChange: (text: string, mentions: string[]) => void; disabled?: boolean }) {
  const members = useMembers();
  return <MentionInput value={value} onChange={onChange} disabled={disabled} loading={members.isLoading} failed={members.isError} options={members.members.filter((member) => member.status === 'ACTIVE').map((member) => ({ id: member.userId, label: member.name, sublabel: member.email }))} />;
}
