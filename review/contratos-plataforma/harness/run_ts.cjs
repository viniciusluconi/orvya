// Executa os schemas Zod ORIGINAIS (cópia de packages/shared/src) sobre casos JSON. Uso: node run_ts.cjs casos.json
const s = require('./shared.cjs');
const { z } = require('zod');
const fs = require('fs');
// Schemas definidos inline nos controllers originais (copiados literalmente).
const ids = z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? undefined : (Array.isArray(v) ? v : [v]).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean)));
const inline = {
  periodQuery: z.object({ period: z.enum(['week', 'month', 'next30', 'last30', 'last90', 'year']).default('month'), responsibleIds: ids }),
  overviewQuery: z.object({ period: z.coerce.number().int().optional(), clientId: z.string().optional() }),
  searchQuery: z.object({ q: z.string().default(''), type: z.enum(['all', 'task', 'deadline', 'hearing', 'event', 'lawsuit', 'case', 'appeal', 'incident', 'consultation', 'contact']).default('all'), limit: z.coerce.number().int().min(1).max(20).default(20) }),
  suggestQuery: z.object({ type: z.enum(['contact', 'client', 'matter', 'lawsuit', 'consultation', 'matter-or-consultation', 'user', 'team', 'responsible', 'stakeholder-role', 'court', 'folder', 'action-type']).default('contact'), q: z.string().max(200).default(''), limit: z.coerce.number().int().min(1).max(50).default(10) }),
  createRole: z.object({ name: z.string().trim().min(2).max(60), oppositeName: z.string().trim().max(60).optional() }),
  alertRead: z.object({ createdAt: z.string().datetime().optional() }).default({}),
  holidayList: z.object({ year: z.coerce.number().int().min(1990).max(2100).default(new Date().getFullYear()) }),
  toggleItem: z.object({ done: z.boolean().optional() }),
  portalClientUpdate: z.object({ status: z.enum(['ACTIVE', 'INACTIVE']) }),
  draftPreview: z.object({ baseDate: s.isoDate.optional().nullable(), steps: z.array(z.object({ sign: z.coerce.number().int().default(1), days: z.coerce.number().int().min(0).max(3650).default(0), businessDays: z.boolean().default(true), baseDate: z.enum(s.WORKFLOW_BASE_DATES).default('ACTIVITY_DATE') })).max(100) }),
  summaryQuery: s.myActivitiesQuery.pick({ responsibleIds: true }),
  alertBulk: z.object({ category: z.enum(s.ALERT_CATEGORIES).optional(), important: z.boolean().optional() }),
  vote: z.object({ vote: z.enum(['UP', 'DOWN']) }),
  activityCancel: s.activityCompleteSchema ? s.activityCompleteSchema.extend({ sourceMovementId: z.string().min(1).optional() }).default({}) : null,
};
const cases = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const out = cases.map((c) => {
  const schema = c.ts.startsWith('inline:') ? inline[c.ts.slice(7)] : s[c.ts];
  if (!schema) return { error: 'schema TS ausente: ' + c.ts };
  try {
    const r = schema.safeParse(c.input ?? {});
    return r.success ? { success: true, data: r.data } : { success: false, issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
  } catch (e) { return { error: String(e) }; }
});
process.stdout.write(JSON.stringify(out));
