import { describe, expect, it } from 'vitest';
import { compareVersions } from './lookups';

describe('versão da API', () => {
  it('compara por partes numéricas, e não como texto', () => {
    expect(compareVersions('1.1.10', '1.1.4')).toBeGreaterThan(0);
    expect(compareVersions('1.1.4', '1.1.4')).toBe(0);
    expect(compareVersions('1.1.3', '1.1.4')).toBeLessThan(0);
    expect(compareVersions('1.2', '1.1.9')).toBeGreaterThan(0);
    expect(compareVersions('2.0.0', '10.0.0')).toBeLessThan(0);
  });
});
