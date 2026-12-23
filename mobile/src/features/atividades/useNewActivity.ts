import { router, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import type { ActivityType } from '@orvya/shared';
import { useToast } from '@/components/Toast';
import type { PickedDocument } from '@/features/documentos/DocumentPicker';
import { api } from '@/lib/api';
import { useMe } from '@/lib/auth';
import { errorMessage, isOffline } from '@/lib/errors';
import type { PickedFile } from '@/lib/files';
import { capitalize } from '@/lib/calendar';
import { findJustCreated, linkDocuments, uploadAttachments } from './queries';
import { endingOf, nounOf } from './rules';
import type { Activity, ActivityDetail } from './types';

/**
 * Criação de uma atividade com os anexos, que só podem ser enviados depois que ela existe. Uma falha nos anexos não desfaz
 * a atividade: a pessoa é avisada e vai para ela, onde pode enviar de novo.
 */
export function useNewActivity(type: ActivityType) {
  const me = useMe();
  const toast = useToast();
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [documents, setDocuments] = useState<PickedDocument[]>([]);
  /** O corpo do último envio, quando ficou sem resposta: o servidor pode ter criado a atividade mesmo assim. */
  const unanswered = useRef<object | null>(null);
  const added =
    type === 'RECORD'
      ? 'O registro foi adicionado'
      : `${capitalize(nounOf(type))} adicionad${endingOf(type)}`;

  const create = async <B extends object>(
    path: string,
    body: B,
    {
      matches,
      update,
    }: {
      /** A atividade é a que saiu daquele corpo. */
      matches: (activity: Activity, sent: B) => boolean;
      /** Grava na atividade já criada o que a pessoa mudou depois do envio sem resposta. */
      update: (created: ActivityDetail, sent: B) => Promise<ActivityDetail>;
    },
  ) => {
    const sent = unanswered.current as B | null;
    const created = sent && (await findJustCreated(type, me.user.id, (activity) => matches(activity, sent)));
    if (sent && created)
      return JSON.stringify(sent) === JSON.stringify(body) ? created : update(created, sent);
    try {
      return await api.post<ActivityDetail>(path, body);
    } catch (error) {
      unanswered.current = isOffline(error) ? body : null;
      throw error;
    }
  };

  /**
   * Envia os anexos e só então avisa que a atividade foi adicionada: antes disso, o atalho "Abrir" tiraria a pessoa do
   * formulário no meio do envio. Devolve a navegação para a atividade quando algum anexo ficou de fora.
   */
  const conclude = async (activityId: string): Promise<void | (() => void)> => {
    const activity = `/atividades/${activityId}` as Href;
    const failures: string[] = [];
    const id = files.length
      ? toast.loading(files.length > 1 ? 'Enviando anexos…' : 'Enviando anexo…')
      : undefined;
    if (files.length) {
      try {
        await uploadAttachments(activityId, files);
      } catch (error) {
        failures.push(`os anexos não foram enviados: ${errorMessage(error)}`);
      }
    }
    if (documents.length) {
      try {
        await linkDocuments(
          activityId,
          documents.map((document) => document.id),
        );
      } catch (error) {
        failures.push(`os documentos do Orvya não foram anexados: ${errorMessage(error)}`);
      }
    }
    if (!failures.length) {
      toast.success(`${added}.`, {
        id,
        action: { label: 'Abrir', onPress: () => router.push(activity) },
      });
      return;
    }
    failures.forEach((failure, index) =>
      toast.error(`${added}, mas ${failure}`, { id: index ? undefined : id }),
    );
    return () => router.replace(activity);
  };

  return {
    files,
    setFiles,
    documents,
    setDocuments,
    hasAttachments: files.length > 0 || documents.length > 0,
    create,
    conclude,
  };
}
