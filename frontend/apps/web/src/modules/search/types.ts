export type SearchType =
  | 'all'
  | 'task'
  | 'deadline'
  | 'hearing'
  | 'event'
  | 'lawsuit'
  | 'case'
  | 'appeal'
  | 'incident'
  | 'consultation'
  | 'contact';

export interface SearchResult {
  id: string;
  title: string;
  type: Exclude<SearchType, 'all'>;
  typeLabel: string;
  subtitle: string | null;
  link: string;
}
