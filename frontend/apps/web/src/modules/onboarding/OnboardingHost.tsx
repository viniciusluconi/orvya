import type React from 'react';
import { useMemo, useState } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { Coachmark } from '@orvya/ui';
import { api } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';

interface ModuleDef {
  key: string;
  match: string[];
  flag?: string;
  coach: { target: string; title: string; text: React.JSX.Element };
}

/** Coachmarks por módulo (doc 01 §7): uma dica por página, exibida até ser dispensada. */
const MODULES: ModuleDef[] = [
  {
    key: 'matters',
    match: ['/app/matters/*'],
    coach: {
      target: '[data-coach="add-matter"]',
      title: 'Adicione processos',
      text: (
        <>
          Use o <strong>+</strong> para cadastrar processos manualmente ou importar pela <strong>busca automática</strong> no tribunal.
        </>
      ),
    },
  },
  {
    key: 'workspace',
    match: ['/app/workspace/*'],
    coach: {
      target: '[data-coach="global-search"]',
      title: 'Encontre tudo em um só lugar',
      text: (
        <>
          A <strong>busca global</strong> procura contatos, processos e atividades ao mesmo tempo.
        </>
      ),
    },
  },
];

/** Host de onboarding (doc 01 §7): coachmark por página. Desligado pela flag `onboarding`. */
export default function OnboardingHost() {
  const perms = usePerms();
  const me = useMe();
  if (me.user.welcomeOabPending) return null;
  if (!perms.feature('onboarding')) return null;
  return <ScopedHost />;
}

function ScopedHost() { const me = useMe(); return <Host key={`${me.user.id}:${me.tenant?.id}`} />; }

function Host() {
  const me = useMe();
  const perms = usePerms();
  const loc = useLocation();
  const scope = `${me.user.id}:${me.tenant?.id}`;
  const tipPrefix = `v2:${me.tenant?.id}:`;
  const [seenTips, setSeenTips] = useState<string[]>(() => (me.preferences?.helpTipsSeen ?? []).filter(t => t.startsWith(tipPrefix)).map(t => t.slice(tipPrefix.length)));

  const mod = useMemo(
    () => MODULES.find((m) => m.match.some((p) => matchPath(p, loc.pathname)) && (!m.flag || perms.feature(m.flag))),
    [loc.pathname], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const dismissTip = async (key: string) => {
    setSeenTips((t) => [...t, key]);
    try {
      await api.post(`/me/help-tips/${encodeURIComponent(key)}/dismiss`);
    } catch {
      /* tolera ausência do endpoint */
    }
    try {
      localStorage.setItem(`orvya.tip.v2:${scope}:${key}`, '1');
    } catch {
      /* ignora */
    }
  };
  const tipSeen = (key: string) => {
    if (seenTips.includes(key)) return true;
    try {
      return localStorage.getItem(`orvya.tip.v2:${scope}:${key}`) === '1';
    } catch {
      return false;
    }
  };

  const coachKey = mod ? `coach.${mod.key}` : null;
  if (!mod || !coachKey || tipSeen(coachKey)) return null;
  return (
    <Coachmark target={mod.coach.target} title={mod.coach.title} onDismiss={() => dismissTip(coachKey)}>
      {mod.coach.text}
    </Coachmark>
  );
}
