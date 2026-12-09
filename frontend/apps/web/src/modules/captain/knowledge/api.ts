// Base de conhecimento do Captain e as ferramentas do escritório: tipos e chaves de cache das telas de
// Configurações › Captain. Tudo aqui é de administrador do escritório.

import { api } from '@/lib/api';

export type DocumentKind = 'UPLOAD' | 'URL' | 'TEXT';

export type DocumentStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | 'EMPTY' | 'GONE';

export type ResponseStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface Assistant {
  id: string;
  name: string;
  description: string | null;
  instructions: string | null;
  responseGuidelines: string[];
  guardrails: string[];
  enabled: boolean;
  isDefault: boolean;
  createdAt: string | null;
  documents: number;
  approvedResponses: number;
  pendingResponses: number;
}

export interface Scenario {
  id: string;
  assistantId: string;
  title: string;
  description: string | null;
  instruction: string;
  enabled: boolean;
}

export interface KnowledgeDocument {
  id: string;
  assistantId: string;
  title: string;
  kind: DocumentKind;
  sourceUrl: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  status: DocumentStatus;
  error: string | null;
  responseCount: number;
  syncEnabled: boolean;
  lastSyncedAt: string | null;
  createdAt: string | null;
}

export interface KnowledgeResponse {
  id: string;
  assistantId: string;
  question: string;
  answer: string;
  status: ResponseStatus;
  source: string;
  documentId: string | null;
  documentTitle: string | null;
  edited: boolean;
  approvedAt: string | null;
  createdAt: string | null;
}

export interface CustomTool {
  id: string;
  assistantId: string;
  slug: string;
  title: string;
  description: string | null;
  endpointUrl: string;
  httpMethod: string;
  headers: Record<string, string>;
  authType: string;
  authHeader: string | null;
  hasSecret: boolean;
  params: { name: string; type?: string; description?: string; required?: boolean }[];
  requestTemplate: string | null;
  responseTemplate: string | null;
  enabled: boolean;
  readOnly: boolean;
  createdAt: string | null;
}

export interface McpServer {
  id: string;
  assistantId: string;
  name: string;
  url: string;
  authType: string;
  authHeader: string | null;
  hasToken: boolean;
  status: string;
  lastError: string | null;
  lastCheckedAt: string | null;
  enabled: boolean;
  tools: number | null;
  approvedTools: number | null;
}

export interface McpTool {
  id: string;
  name: string;
  description: string | null;
  readOnly: boolean;
  approved: boolean;
  enabled: boolean;
}

/** Uma ação que o Captain quer fazer e que só roda depois de a pessoa confirmar na tela. */
export interface PendingCall {
  callId: string;
  name: string;
  title: string;
  kind: 'BUILTIN' | 'CUSTOM' | 'MCP';
  summary: string;
  arguments: Record<string, unknown>;
}

export interface RunResult {
  runId: string;
  status: 'RUNNING' | 'AWAITING_APPROVAL' | 'DONE' | 'FAILED' | 'STOPPED';
  text: string;
  tools: string[];
  proposals: unknown[];
  pending: PendingCall[];
}

const BASE = '/captain/knowledge';

const TOOLS = '/captain/tools';

export const ASSISTANTS_KEY = ['captain', 'assistants'] as const;

export const documentsKey = (assistantId: string) => ['captain', 'documents', assistantId] as const;

export const responsesKey = (assistantId: string, status: string, page: number) =>
  ['captain', 'responses', assistantId, status, page] as const;

export const scenariosKey = (assistantId: string) => ['captain', 'scenarios', assistantId] as const;

export const customToolsKey = (assistantId: string) => ['captain', 'customTools', assistantId] as const;

export const mcpServersKey = (assistantId: string) => ['captain', 'mcpServers', assistantId] as const;

export const mcpToolsKey = (serverId: string) => ['captain', 'mcpTools', serverId] as const;

export const knowledgeApi = {
  assistants: (signal?: AbortSignal) =>
    api.get<{ items: Assistant[]; limit: number }>(`${BASE}/assistants`, undefined, { signal }),
  createAssistant: (body: Record<string, unknown>) => api.post<Assistant>(`${BASE}/assistants`, body),
  updateAssistant: (id: string, body: Record<string, unknown>) =>
    api.patch<Assistant>(`${BASE}/assistants/${id}`, body),
  setDefaultAssistant: (id: string) => api.post<Assistant>(`${BASE}/assistants/${id}/default`, {}),
  removeAssistant: (id: string) => api.del<void>(`${BASE}/assistants/${id}`),

  scenarios: (assistantId: string, signal?: AbortSignal) =>
    api.get<{ items: Scenario[] }>(`${BASE}/assistants/${assistantId}/scenarios`, undefined, { signal }),
  createScenario: (assistantId: string, body: Record<string, unknown>) =>
    api.post<Scenario>(`${BASE}/assistants/${assistantId}/scenarios`, body),
  updateScenario: (id: string, body: Record<string, unknown>) =>
    api.patch<Scenario>(`${BASE}/scenarios/${id}`, body),
  removeScenario: (id: string) => api.del<void>(`${BASE}/scenarios/${id}`),

  documents: (assistantId: string, signal?: AbortSignal) =>
    api.get<{ items: KnowledgeDocument[]; limit: number }>(
      `${BASE}/assistants/${assistantId}/documents`,
      undefined,
      { signal },
    ),
  /** Arquivo, endereço ou texto: todos pelo mesmo caminho. O arquivo vai em base64 e é guardado cifrado. */
  createDocument: (assistantId: string, body: Record<string, unknown>) =>
    api.post<KnowledgeDocument>(`${BASE}/assistants/${assistantId}/documents`, body),
  updateDocument: (id: string, body: Record<string, unknown>) =>
    api.patch<KnowledgeDocument>(`${BASE}/documents/${id}`, body),
  reindexDocument: (id: string) => api.post<KnowledgeDocument>(`${BASE}/documents/${id}/reindex`, {}),
  removeDocument: (id: string) => api.del<void>(`${BASE}/documents/${id}`),

  responses: (assistantId: string, query: Record<string, string | number>, signal?: AbortSignal) =>
    api.get<{
      items: KnowledgeResponse[];
      total: number;
      page: number;
      perPage: number;
      counts: { pending: number; approved: number; rejected: number };
    }>(`${BASE}/assistants/${assistantId}/responses`, query, { signal }),
  createResponse: (assistantId: string, body: Record<string, unknown>) =>
    api.post<KnowledgeResponse>(`${BASE}/assistants/${assistantId}/responses`, body),
  updateResponse: (id: string, body: Record<string, unknown>) =>
    api.patch<KnowledgeResponse>(`${BASE}/responses/${id}`, body),
  approveResponse: (id: string) => api.post<KnowledgeResponse>(`${BASE}/responses/${id}/approve`, {}),
  rejectResponse: (id: string) => api.post<KnowledgeResponse>(`${BASE}/responses/${id}/reject`, {}),
  removeResponse: (id: string) => api.del<void>(`${BASE}/responses/${id}`),

  customTools: (assistantId: string, signal?: AbortSignal) =>
    api.get<{ items: CustomTool[] }>(`${TOOLS}/assistants/${assistantId}/custom`, undefined, { signal }),
  createCustomTool: (assistantId: string, body: Record<string, unknown>) =>
    api.post<CustomTool>(`${TOOLS}/assistants/${assistantId}/custom`, body),
  updateCustomTool: (id: string, body: Record<string, unknown>) =>
    api.patch<CustomTool>(`${TOOLS}/custom/${id}`, body),
  testCustomTool: (id: string, body: Record<string, unknown>) =>
    api.post<{ ok: boolean; status?: number; result?: unknown; error?: string }>(
      `${TOOLS}/custom/${id}/test`,
      body,
    ),
  removeCustomTool: (id: string) => api.del<void>(`${TOOLS}/custom/${id}`),

  mcpServers: (assistantId: string, signal?: AbortSignal) =>
    api.get<{ items: McpServer[] }>(`${TOOLS}/assistants/${assistantId}/mcp`, undefined, { signal }),
  createMcpServer: (assistantId: string, body: Record<string, unknown>) =>
    api.post<McpServer>(`${TOOLS}/assistants/${assistantId}/mcp`, body),
  updateMcpServer: (id: string, body: Record<string, unknown>) =>
    api.patch<McpServer>(`${TOOLS}/mcp/${id}`, body),
  refreshMcpServer: (id: string) => api.post<McpServer>(`${TOOLS}/mcp/${id}/refresh`, {}),
  mcpTools: (serverId: string, signal?: AbortSignal) =>
    api.get<{ items: McpTool[] }>(`${TOOLS}/mcp/${serverId}/tools`, undefined, { signal }),
  setMcpToolApproval: (id: string, body: Record<string, unknown>) =>
    api.patch<McpTool>(`${TOOLS}/mcp/tools/${id}`, body),
  removeMcpServer: (id: string) => api.del<void>(`${TOOLS}/mcp/${id}`),

  play: (body: Record<string, unknown>) => api.post<RunResult>('/captain/playground', body),
  resumeRun: (id: string, decisions: { callId: string; approved: boolean }[]) =>
    api.post<RunResult>(`/captain/runs/${id}/resume`, { decisions }),
  cancelRun: (id: string) => api.post<unknown>(`/captain/runs/${id}/cancel`, {}),
};
