import { describe, expect, it } from 'vitest';
import { formatMatterTitle, matterPartyPole } from './matters';

/** Os mesmos nomes de backend/tests/Feature/F1AudienciasPoloTest.php. */
const ACTIVE =
  'Autora, Ofendida, Querelante, Denunciante, Demandante, Promovente, Postulante, Arrestante, Alimentando, Alimentanda, Credor, Credora, Polo Ativo';
const PASSIVE =
  'Ré, Acusada, Adotada, Agravada, Apelada, Comunicada, Corrigida, Embargada, Excepta, Executada, Expropriada, Impetrada, Impugnada, Interpelada, Inventariada, Noticiada, Notificada, Nunciada, Ofensora, Oposta, Reclamada, Recorrida, Representada, Requerida, Suscitada, Querelado, Querelada, Denunciado, Denunciada, Demandado, Demandada, Promovido, Promovida, Arrestado, Arrestada, Alimentante, Devedor, Devedora, Autoridade coatora, Polo Passivo';

describe('polo das qualificações', () => {
  it.each(ACTIVE.split(', '))('%s é do polo ativo', (name) => {
    expect(matterPartyPole(name)).toBe('ACTIVE');
  });
  it.each(PASSIVE.split(', '))('%s é do polo passivo', (name) => {
    expect(matterPartyPole(name)).toBe('PASSIVE');
  });
  it('não inventa polo para quem não é parte', () => {
    for (const name of ['Juiz', 'Terceiro interessado', 'Assistente'])
      expect(matterPartyPole(name)).toBeNull();
  });
  it('mostra a parte contrária no título', () => {
    expect(
      formatMatterTitle([
        { name: 'Ana Souza', roleName: 'Embargante' },
        { name: 'Bruna Lima', roleName: 'Embargada' },
      ]),
    ).toBe('Ana Souza x Bruna Lima');
  });
});
