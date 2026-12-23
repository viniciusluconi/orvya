import { api, type Query } from '@/lib/api';
import { useCursorList, type CursorPage } from '@/lib/lists';
import type { DocumentItem } from './types';

/** Documentos do escritório, com os filtros de GET /documents. */
export const useDocumentList = (query: Query, enabled = true) =>
  useCursorList<DocumentItem>({
    queryKey: ['documents', 'list', query],
    fetchPage: (cursor, signal) =>
      api.get<CursorPage<DocumentItem>>('/documents', { ...query, limit: 30, cursor }, { signal }),
    enabled,
  });
