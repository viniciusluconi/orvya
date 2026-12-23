import { useState } from 'react';
import { ScrollView } from 'react-native';
import { SkeletonRows } from '@/components/Loading';
import { GroupTitle } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { ErrorState } from '@/components/States';
import { useChatConfig } from './api';
import { DeepRow, SkillRow } from './PickerRows';
import type { Skill } from './types';

/** Habilidades do Assistente, por assunto. A escolha só vale depois que a folha sai: ela pode abrir outra. */
export function SkillsSheet({
  open,
  deep,
  onChoose,
  onDeep,
  onClose,
}: {
  open: boolean;
  deep: boolean;
  onChoose: (skill: Skill) => void;
  onDeep: () => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<Skill | null>(null);
  const { data, isPending, error, refetch } = useChatConfig(open);
  const skills = data?.skills ?? [];
  const groups = [...new Set(skills.map((skill) => skill.group))];
  return (
    <Sheet
      open={open}
      onClose={onClose}
      onClosed={() => {
        if (!chosen) return;
        setChosen(null);
        onChoose(chosen);
      }}
      title="Habilidades"
      description="Instruções prontas para as tarefas do dia a dia. Também dá para escolher digitando / na caixa."
      tall
    >
      <ScrollView>
        <GroupTitle title="Modo de resposta" />
        <DeepRow
          selected={deep}
          onPress={() => {
            onDeep();
            onClose();
          }}
        />
        {groups.map((group) => [
          <GroupTitle key={group} title={group} />,
          ...skills
            .filter((skill) => skill.group === group)
            .map((skill) => (
              <SkillRow
                key={skill.id}
                skill={skill}
                onPress={() => {
                  setChosen(skill);
                  onClose();
                }}
              />
            )),
        ])}
        {isPending && <SkeletonRows rows={5} />}
        {!data && error && <ErrorState error={error} onRetry={() => void refetch()} />}
      </ScrollView>
    </Sheet>
  );
}
