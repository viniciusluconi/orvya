import { describe, expect, it } from 'vitest';
import { gradeProfiles, type PublicGrade } from './engine/server/publicCourts/courts';

describe('prioridade da busca autenticada', () => {
  for (const grade of ['G1', 'G2', 'TR'] satisfies PublicGrade[]) {
    it(`prioriza a conta do TJRJ no ${grade} mesmo para número e coleta anterior do PJe`, () => {
      const profiles = gradeProfiles('TJRJ', grade, '08000000020268190001', {
        useAccount: true,
        preferredSystem: 'PJE',
      });
      expect(profiles.map((profile) => profile.system)).toEqual(['EPROC', 'PJE']);
    });

    it(`preserva a preferência pública do TJRJ no ${grade} sem conta ativa`, () => {
      expect(gradeProfiles('TJRJ', grade, '08000000020268190001')[0].system).toBe('PJE');
      expect(gradeProfiles('TJRJ', grade, undefined, {
        useAccount: false,
        preferredSystem: 'PJE',
      })[0].system).toBe('PJE');
    });

    it(`prioriza a conta do TJMS no ${grade} sobre o e-SAJ da coleta anterior`, () => {
      expect(gradeProfiles('TJMS', grade, undefined, {
        useAccount: true,
        preferredSystem: 'ESAJ',
      }).map((profile) => profile.system)).toEqual(['EPROC', 'ESAJ']);
      expect(gradeProfiles('TJMS', grade, undefined, {
        useAccount: false,
        preferredSystem: 'ESAJ',
      })[0].system).toBe('ESAJ');
    });
  }
});
