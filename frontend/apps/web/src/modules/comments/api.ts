import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export type CommentEntity = 'MATTER' | 'CONSULTATION' | 'CONTACT';

export interface RecordComment {
  id: string;
  text: string;
  createdAt: string;
  authorId: string | null;
  authorName: string | null;
  mentions: { id: string; name: string | null }[];
  canDelete: boolean;
}

export interface FollowState {
  following: boolean;
  followers: number;
}

export const commentsKey = (entity: CommentEntity, id: string) => ['comments', entity, id] as const;
export const followKey = (entity: CommentEntity, id: string) => ['follows', entity, id] as const;

export function useComments(entity: CommentEntity, id: string) {
  return useQuery({
    queryKey: commentsKey(entity, id),
    queryFn: ({ signal }) => api.get<RecordComment[]>('/comments', { entity, id }, { signal }),
  });
}

export function useFollow(entity: 'MATTER' | 'CONSULTATION', id: string) {
  return useQuery({
    queryKey: followKey(entity, id),
    queryFn: ({ signal }) => api.get<FollowState>('/follows', { entity, id }, { signal }),
  });
}
