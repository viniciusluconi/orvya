import { z } from 'zod';

export const ACQUISITION_DAYS = 90;
export const acquisitionConsentSchema = z.object({ analytics: z.boolean(), marketing: z.boolean() });
export const planIntentSchema = z.object({ plan: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/), cycle: z.enum(['MONTHLY', 'YEARLY']) });
const campaignToken = z.string().trim().max(100).regex(/^[\p{L}\p{N} _.,:+/\-]*$/u);
export const acquisitionTouchSchema = z.object({
  utm_source: campaignToken.optional(), utm_medium: campaignToken.optional(), utm_campaign: campaignToken.optional(),
  utm_content: campaignToken.optional(), utm_term: campaignToken.optional(),
  landing: z.string().max(500), referrer: z.string().max(255).optional(),
  fbc: z.string().max(250).regex(/^fb\.1\.\d{10,13}\.[A-Za-z0-9_-]+$/).optional(),
  fbp: z.string().max(100).regex(/^fb\.1\.\d{10,13}\.\d+$/).optional(),
});
export const acquisitionUpdateSchema = z.object({
  consent: acquisitionConsentSchema, decided: z.boolean().default(true),
  touch: acquisitionTouchSchema.optional(), intent: planIntentSchema.optional(),
});
export type AcquisitionTouch = z.infer<typeof acquisitionTouchSchema> & { at: string };
export type AcquisitionContext = { first: AcquisitionTouch | null; last: AcquisitionTouch | null };
export const signupStageSchema = z.object({ stage: z.enum(['START', 'DETAILS_VALID', 'CODE_SENT', 'CODE_RESENT', 'VERIFY_ERROR', 'SUBMIT_ERROR', 'COMPLETE']) });
export type ConversionReceipt = { event_name: 'CompleteRegistration' | 'StartTrial' | 'Purchase'; event_id: string; marketingAllowed?: boolean; value?: number; currency?: string };

/** Only public entry routes. Never persist queries, fragments, credentials or legal record paths. */
export function sanitizeAcquisitionTouch(input: z.infer<typeof acquisitionTouchSchema>, origins: string[], now = new Date()): AcquisitionTouch | null {
  const internal = origins.map(origin => new URL(origin).hostname);
  let landing: URL;
  try { landing = new URL(input.landing); } catch { return null; }
  if (!origins.includes(landing.origin)) return null;
  const path = /^\/(?:$|planos\/?$|signup\/?$|plataforma\/?$|recursos\/[a-z0-9-]+\/?$)/.test(landing.pathname) ? landing.pathname : '/';
  let referrer: string | undefined;
  try {
    const ref = new URL(input.referrer ?? '');
    if (['http:', 'https:'].includes(ref.protocol) && !internal.includes(ref.hostname) && !['accounts.google.com', 'accounts.google.com.br'].includes(ref.hostname)) referrer = ref.origin;
  } catch { /* Direct navigation. */ }
  const utms = Object.fromEntries(Object.entries(input).filter(([key, value]) => key.startsWith('utm_') && value));
  if (!Object.keys(utms).length && !referrer && !input.fbc) return null;
  return { ...utms, landing: `${landing.origin}${path}`, ...(referrer ? { referrer } : {}), ...(input.fbc ? { fbc: input.fbc } : {}), ...(input.fbp ? { fbp: input.fbp } : {}), at: now.toISOString() };
}
export function mergeAcquisition(context: AcquisitionContext, touch: AcquisitionTouch | null): AcquisitionContext {
  return touch ? { first: context.first ?? touch, last: touch } : context;
}
