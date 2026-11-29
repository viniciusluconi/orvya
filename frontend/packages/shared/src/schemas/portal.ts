// Schemas Zod do módulo "portal" (Portal do Cliente).

export interface PortalNewsItem {
  id: string;
  title: string;
  body: string;
  date: string;
  link?: string | null;
}
