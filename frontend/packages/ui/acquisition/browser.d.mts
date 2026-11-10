export function initializeAcquisition(options?: { surface?: 'app' | 'website' }): Promise<void>;
export function prepareAcquisition(): Promise<void>;
export function acquisitionStage(stage: 'START'|'DETAILS_VALID'|'CODE_SENT'|'CODE_RESENT'|'VERIFY_ERROR'|'SUBMIT_ERROR'|'COMPLETE'): Promise<void>;
export function acquisitionIntent(): {plan: string; cycle: 'MONTHLY'|'YEARLY'} | null;
export function trackConversions(receipts?: {event_name: string; event_id: string; value?: number; currency?: string}[]): void;
