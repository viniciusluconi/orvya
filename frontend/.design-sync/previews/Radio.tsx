import { useState } from 'react';
import { Radio } from '@orvya/ui';

export const Matrix = () => {
  const [perm, setPerm] = useState<Record<string, string>>({ processos: 'editar', financeiro: 'ver' });
  const levels = ['ver', 'editar', 'nenhum'];
  return (
    <table className="text-sm">
      <thead>
        <tr className="text-left text-muted-foreground">
          <th className="pr-6 pb-2 font-normal">Módulo</th>
          {levels.map((l) => (
            <th key={l} className="px-4 pb-2 font-normal capitalize">
              {l}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {['processos', 'financeiro'].map((m) => (
          <tr key={m}>
            <td className="pr-6 py-2 capitalize">{m}</td>
            {levels.map((l) => (
              <td key={l} className="px-4 py-2">
                <Radio
                  name={m}
                  aria-label={`${m}: ${l}`}
                  checked={perm[m] === l}
                  onCheckedChange={() => setPerm({ ...perm, [m]: l })}
                />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

export const WithLabel = () => (
  <div className="flex flex-col gap-3">
    <Radio name="single" label="Enviar agora" checked onCheckedChange={() => undefined} />
    <Radio name="single-2" label="Agendar envio" checked={false} onCheckedChange={() => undefined} />
  </div>
);
