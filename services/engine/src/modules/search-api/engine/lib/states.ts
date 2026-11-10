/** Unidades da Federação com o código usado no número CNJ (J = 6 e 8). */
export type BrazilState = {
  /** Código de 2 dígitos no número CNJ. */
  code: string;
  uf: string;
  name: string;
  /** Preposição usada nos nomes dos tribunais ("Tribunal de Justiça do Acre"). */
  preposition: 'de' | 'do' | 'da';
};

export const BRAZIL_STATES: BrazilState[] = [
  { code: '01', uf: 'AC', name: 'Acre', preposition: 'do' },
  { code: '02', uf: 'AL', name: 'Alagoas', preposition: 'de' },
  { code: '03', uf: 'AP', name: 'Amapá', preposition: 'do' },
  { code: '04', uf: 'AM', name: 'Amazonas', preposition: 'do' },
  { code: '05', uf: 'BA', name: 'Bahia', preposition: 'da' },
  { code: '06', uf: 'CE', name: 'Ceará', preposition: 'do' },
  { code: '07', uf: 'DF', name: 'Distrito Federal', preposition: 'do' },
  { code: '08', uf: 'ES', name: 'Espírito Santo', preposition: 'do' },
  { code: '09', uf: 'GO', name: 'Goiás', preposition: 'de' },
  { code: '10', uf: 'MA', name: 'Maranhão', preposition: 'do' },
  { code: '11', uf: 'MT', name: 'Mato Grosso', preposition: 'de' },
  { code: '12', uf: 'MS', name: 'Mato Grosso do Sul', preposition: 'de' },
  { code: '13', uf: 'MG', name: 'Minas Gerais', preposition: 'de' },
  { code: '14', uf: 'PA', name: 'Pará', preposition: 'do' },
  { code: '15', uf: 'PB', name: 'Paraíba', preposition: 'da' },
  { code: '16', uf: 'PR', name: 'Paraná', preposition: 'do' },
  { code: '17', uf: 'PE', name: 'Pernambuco', preposition: 'de' },
  { code: '18', uf: 'PI', name: 'Piauí', preposition: 'do' },
  { code: '19', uf: 'RJ', name: 'Rio de Janeiro', preposition: 'do' },
  { code: '20', uf: 'RN', name: 'Rio Grande do Norte', preposition: 'do' },
  { code: '21', uf: 'RS', name: 'Rio Grande do Sul', preposition: 'do' },
  { code: '22', uf: 'RO', name: 'Rondônia', preposition: 'de' },
  { code: '23', uf: 'RR', name: 'Roraima', preposition: 'de' },
  { code: '24', uf: 'SC', name: 'Santa Catarina', preposition: 'de' },
  { code: '25', uf: 'SE', name: 'Sergipe', preposition: 'de' },
  { code: '26', uf: 'SP', name: 'São Paulo', preposition: 'de' },
  { code: '27', uf: 'TO', name: 'Tocantins', preposition: 'do' },
];
