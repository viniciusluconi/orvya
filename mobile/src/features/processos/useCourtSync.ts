import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useToast } from '@/components/Toast';
import { api } from '@/lib/api';

/** Quando reler a lista depois de pedir a atualização: o tribunal responde aos poucos, em segundo plano. */
const CHECKS = [30_000, 90_000, 180_000];

/** "Atualizar com o tribunal": antecipa a leitura automática e relê os andamentos algumas vezes nos minutos seguintes. */
export function useCourtSync(matterId: string) {
  const client = useQueryClient();
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!round) return;
    const timers = CHECKS.map((delay) =>
      setTimeout(() => {
        void client.invalidateQueries({ queryKey: ['matters'] });
        if (delay === CHECKS.at(-1)) setRound(0);
      }, delay),
    );
    return () => timers.forEach(clearTimeout);
  }, [round, client]);

  const sync = async () => {
    setSending(true);
    const id = toast.loading('Atualizando com o tribunal…');
    try {
      const { queued } = await api.post<{ queued: number; running: number }>(`/matters/${matterId}/sync`, {});
      toast.success(
        queued
          ? 'Atualização iniciada. Os andamentos, documentos e partes chegam em alguns minutos.'
          : 'O processo já está sendo atualizado com o tribunal.',
        { id },
      );
      setRound(Date.now());
    } catch (error) {
      toast.error(error, { id });
    } finally {
      setSending(false);
    }
  };
  return { sync, sending, waiting: round > 0 };
}
