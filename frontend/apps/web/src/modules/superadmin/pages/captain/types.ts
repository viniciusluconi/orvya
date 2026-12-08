// Tipos do Amicus no Super Admin (respostas de /superadmin/captain/*).

export type EngineProvider = 'ANTHROPIC' | 'CHATGPT';

export interface CaptainSettingsView {
  keySource: 'settings' | 'env' | null;
  keyLast4: string | null;
  /** Credencial da Anthropic: chave de API do Console ou token do Claude Code (`claude setup-token`). */
  keyKind: 'API_KEY' | 'CLAUDE_CODE' | null;
  codeTokenAvailable: boolean;
  /** Login pelo servidor (popup com o link); sem ele, o token/auth.json é colado. */
  serverLogin: boolean;
  /** ChatGPT do motor, pelo login do Codex CLI. */
  chatgpt: { connected: boolean; email: string | null; plan: string | null; connectedAt: string | null; codexAvailable: boolean };
  /** Conta do Amicus no app do escritório. */
  officeProvider: EngineProvider;
  ready: Record<EngineProvider, boolean>;
}

export const MODEL_LABEL: Record<string, string> = {
  'claude-opus-5-5': 'Claude Opus 5.5',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
  'claude-haiku-5-5': 'Claude Haiku 5.5',
  'claude-fable-5-2': 'Claude Fable 5.2',
};
