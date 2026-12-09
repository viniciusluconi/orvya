import { useEffect, useState } from 'react';

/** Contagem regressiva do reenvio e prazo de um código enviado por e-mail. */
export function useCodeTimer(resendAt: string, expiresAt: string) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return {
    wait: Math.max(0, Math.ceil((new Date(resendAt).getTime() - now) / 1000)),
    expired: new Date(expiresAt).getTime() <= now,
  };
}
