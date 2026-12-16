import { lazy, Suspense } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { EmptyState, PageHeader, PageLoading } from '@orvya/ui';
import { usePerms } from '@/lib/auth';
import { ADMIN_TAB_LINKS, AdminTabs, useAdminTabItems, type AdminTabKey as TabKey } from './AdminTabs';

const OfficeTab = lazy(() => import('./OfficeTab'));
const TeamsTab = lazy(() => import('./TeamsTab'));
const AccessTab = lazy(() => import('./AccessTab'));
const TablesTab = lazy(() => import('./TablesTab'));
const TagsTab = lazy(() => import('./TagsTab'));
const MessageTemplatesTab = lazy(() => import('../messages/MessageTemplatesTab'));
const HolidaysTab = lazy(() => import('./HolidaysTab'));
const CaptainTab = lazy(() => import('./CaptainTab'));

/** Configurações do escritório (doc 01 §3.19). */
export default function AdminPage() {
  const { tab = 'office' } = useParams();
  const perms = usePerms();
  const items = useAdminTabItems();
  if (!perms.can('admin.access'))
    return (
      <>
        <PageHeader title="Configurações" />
        <EmptyState
          illustration="lock"
          title="Acesso restrito"
          description="Somente administradores do escritório acessam esta área."
        />
      </>
    );
  if (ADMIN_TAB_LINKS[tab as TabKey]) return <Navigate to={ADMIN_TAB_LINKS[tab as TabKey]!} replace />;
  if (!items.some((i) => i.key === tab)) return <Navigate to="/app/config/office" replace />;
  return (
    <>
      <AdminTabs active={tab as TabKey} />
      <div className="flex flex-col gap-5">
        <Suspense fallback={<PageLoading />}>
          {tab === 'office' && <OfficeTab />}
          {tab === 'teams' && <TeamsTab />}
          {tab === 'access' && <AccessTab />}

          {tab === 'tables' && <TablesTab />}
          {tab === 'tags' && <TagsTab />}
          {tab === 'messages' && <MessageTemplatesTab />}
          {tab === 'holidays' && <HolidaysTab />}
          {tab === 'captain' && <CaptainTab />}
        </Suspense>
      </div>
    </>
  );
}
