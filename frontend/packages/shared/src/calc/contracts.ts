import type { CalculationInput, CalculationResult } from './engine/types';
export interface ComputeResponse {
  input: CalculationInput;
  result: CalculationResult;
  computedAt: string;
  indexVersions: Record<string, number>;
}
