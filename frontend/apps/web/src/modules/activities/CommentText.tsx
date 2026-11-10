import { MentionText } from '@orvya/ui';
import { useMembers } from '@/lib/lookups';

export function CommentText({ text, mentions = [] }: { text: string; mentions?: string[] }) {
  const { members } = useMembers();
  return <MentionText text={text} options={members.filter((member) => mentions.includes(member.userId)).map((member) => ({ id: member.userId, label: member.name }))} />;
}
