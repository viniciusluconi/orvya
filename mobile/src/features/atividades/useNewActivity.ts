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
  /** O último envio ficou sem resposta. */
  const unanswered = useRef(false);
  const added =
    type === 'RECORD'
      ? 'O registro foi adicionado'
      : `${capitalize(nounOf(type))} adicionad${endingOf(type)}`;

  const create = async (path: string, body: unknown, matches: (activity: Activity) => boolean) => {
    if (unanswered.current) {
      const existing = await findJustCreated(type, me.user.id, matches);
      if (existing) return existing;
    }
    try {
      return await api.post<ActivityDetail>(path, body);
    } catch (error) {
      unanswered.current = isOffline(error);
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
