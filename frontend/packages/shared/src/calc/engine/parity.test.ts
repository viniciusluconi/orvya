import { describe, expect, it } from 'vitest';
import golden from '../fixtures/golden.json';
import series from '../fixtures/series.json';
import { calculate } from './calculate';
import { validateInput } from './validate';
import { InMemoryProvider, type SeriesData } from './in-memory-provider';
import { currencyDivisor } from './currency';
import { CalcError, ValidationFailed } from './errors';

describe(`paridade com motor original ${golden.sourceCommit}`, () => {
  for (const scenario of golden.cases)
    it(scenario.name, () => {
      try {
        const result = calculate(
          validateInput(scenario.input),
          new InMemoryProvider(series as Record<string, SeriesData>),
        );
        expect(scenario.error).toBeUndefined();
        expect(result).toEqual(scenario.result);
      } catch (e) {
        if (!scenario.error) throw e;
        expect(e instanceof CalcError || e instanceof ValidationFailed).toBe(true);
        expect(
          JSON.parse(
            JSON.stringify({
              code: (e as CalcError).code,
              errors: (e as ValidationFailed).errors?.map((e) => ({ code: e.code, details: e.details })),
              details: (e as CalcError).details,
            }),
          ),
        ).toEqual(scenario.error);
      }
    });
  it('aplica a conversão do Cruzeiro Real para Real', () => {
    expect(currencyDivisor('1994-06-30', '1994-07-01').toString()).toBe('2750');
  });
});
