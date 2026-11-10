import { Injectable } from '@nestjs/common';

/**
 * Shim de modules/tenants/plan-limits.service.ts. Limites de plano são regra de negócio do Laravel: antes de disparar
 * `searchApi.datajud.enrich`, o agendador reconcilia as cotas com `PlanLimitsService::monitoringQuota`. O job copiado
 * continua chamando este método, que aqui não faz nada.
 */
@Injectable()
export class PlanLimitsService {
  async monitoringQuota(_tenantId?: string) {
    return null;
  }
}
