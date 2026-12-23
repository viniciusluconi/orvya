import { useEffect, useState } from 'react';

/**
 * Contagem do reenvio e prazo do código, como no web. A conta sai sempre das datas do servidor: quem foi ao e-mail e
 * voltou vê o tempo certo.
 */
export function useCodeTimer(resendAt: string, expiresAt: string) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return {
    wait: Math.max(0, Math.ceil((Date.parse(resendAt) - now) / 1000)),
    expired: Date.parse(expiresAt) <= now,
  };
}
