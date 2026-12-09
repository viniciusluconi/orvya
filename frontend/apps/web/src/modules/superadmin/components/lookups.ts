import type { AcOption } from '@orvya/ui';
import { api } from '@/lib/api';
import type { AdminPage } from '../ui';

// Carregadores para autocompletes do painel (escritórios e usuários).

export async function loadTenants(q: string): Promise<AcOption[]> {
  if (q.trim().length < 2) return [];
  const r = await api.get<AdminPage<{ id: string; name: string; slug: string }>>(
    '/superadmin/options/tenants',
    { q: q.trim() },
  );
  return r.data.map((t) => ({ id: t.id, label: t.name, sublabel: t.slug }));
}

export async function loadUsers(q: string): Promise<AcOption[]> {
  if (q.trim().length < 2) return [];
  const r = await api.get<AdminPage<{ id: string; name: string; email: string }>>(
    '/superadmin/options/users',
    { q: q.trim() },
  );
  return r.data.map((u) => ({ id: u.id, label: u.name, sublabel: u.email }));
}
