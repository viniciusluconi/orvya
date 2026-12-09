import { useId } from 'react';
import { Checkbox, Icon } from '@orvya/ui';
import { planAvailability, type AuthMethod, type Channel, type OdsignPlan } from './api';
import { ADVANCED_AUTH, AUTH_METHOD_ICON, AUTH_METHODS, toggleAuth } from './labels';

/**
 * Formas de autenticação de quem assina, como na tela Preparar do ODSign: caixas de seleção em duas colunas —
 * **Autenticação padrão** (link pessoal, assinatura na tela e os códigos) e **Autenticação avançada** (documento
 * pessoal e selfie). Várias por pessoa, com as regras da combinação em `toggleAuth`. A forma indisponível (fora do
 * plano, ou o código por e-mail sem o envio por e-mail) não entra na lista; só continua à vista se já estiver escolhida.
 */
export function AuthMethods({
  value,
  onChange,
  channel,
  plan,
  labelledBy,
}: {
  value: AuthMethod[];
  onChange: (next: AuthMethod[]) => void;
  channel: Channel;
  plan: OdsignPlan | null;
  /** Id do rótulo "Forma de autenticação": nomeia o grupo inteiro para quem usa leitor de tela. */
  labelledBy: string;
}) {
  const name = useId();
  // O código por e-mail exige o convite por e-mail (regra do ODSign).
  const emailBlocked = channel !== 'email';
  const options = AUTH_METHODS.map((m) => {
    const chosen = value.includes(m.value);
    const availability = planAvailability(plan, 'auth_methods', m.value);
    const byPlan = availability?.available === false;
    const blocked = m.value === 'email' && emailBlocked;
    return {
      ...m,
      chosen,
      // A indisponível não entra na lista; a já escolhida fica, para dar para desmarcar.
      visible: chosen || (!byPlan && !blocked),
      suffix: chosen && byPlan ? ' (indisponível)' : chosen && blocked ? ' (só com envio por e-mail)' : '',
    };
  }).filter((m) => m.visible);

  const groups = [
    { key: 'standard', title: 'Autenticação padrão', items: options.filter((m) => !ADVANCED_AUTH.includes(m.value)) },
    { key: 'advanced', title: 'Autenticação avançada', items: options.filter((m) => ADVANCED_AUTH.includes(m.value)) },
  ].filter((g) => g.items.length);

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-labelledby={labelledBy} className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
        {groups.map((g) => (
          <div key={g.key} role="group" aria-labelledby={`${name}-${g.key}`} className="min-w-0">
            <p id={`${name}-${g.key}`} className="m-0 mb-2 text-sm font-medium text-foreground">
              {g.title}
            </p>
            <div className="flex flex-col gap-3">
              {g.items.map((m) => (
                <Checkbox
                  key={m.value}
                  checked={m.chosen}
                  onCheckedChange={(c) => onChange(toggleAuth(value, m.value, c === true))}
                  label={
                    <span className="flex min-w-0 items-start gap-2">
                      <Icon name={AUTH_METHOD_ICON[m.value]} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="min-w-0">{`${m.label}${m.suffix}`}</span>
                    </span>
                  }
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
