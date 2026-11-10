import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

const STORAGE_KEY = 'orvya.superadmin.cli.expanded';
const IMAGES_STORAGE_KEY = 'orvya.superadmin.cli.images.visible';
function readExpanded() {
  try { return localStorage.getItem(STORAGE_KEY) === 'true'; } catch { return false; }
}
function readImagesVisible() {
  try { return localStorage.getItem(IMAGES_STORAGE_KEY) !== 'false'; } catch { return true; }
}

function useCliLayoutState() {
  const { pathname } = useLocation();
  const [expanded, setExpanded] = useState(readExpanded);
  const [imagesVisible, setImagesVisible] = useState(readImagesVisible);
  const [tabsHost, setTabsHost] = useState<HTMLDivElement | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [headerHeight, setHeaderHeight] = useState(96);
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, String(expanded)); } catch { /* Mantém o modo nesta sessão. */ }
  }, [expanded]);
  useEffect(() => {
    try { localStorage.setItem(IMAGES_STORAGE_KEY, String(imagesVisible)); } catch { /* Mantém a escolha nesta sessão. */ }
  }, [imagesVisible]);
  const fullscreen = expanded && pathname.replace(/\/$/, '') === '/superadmin/ops/cli';
  return useMemo(() => ({ expanded, setExpanded, imagesVisible, setImagesVisible, fullscreen, tabsHost, setTabsHost, toolbarHost, setToolbarHost, headerHeight, setHeaderHeight }),
    [expanded, setExpanded, imagesVisible, fullscreen, tabsHost, toolbarHost, headerHeight]);
}

const CliLayoutContext = createContext<ReturnType<typeof useCliLayoutState> | null>(null);

export function SuperAdminCliLayoutProvider({ children }: { children: ReactNode }) {
  const value = useCliLayoutState();
  return <CliLayoutContext.Provider value={value}>{children}</CliLayoutContext.Provider>;
}

export function useSuperAdminCliLayout() {
  const value = useContext(CliLayoutContext);
  if (!value) throw new Error('CLI layout requires SuperAdminCliLayoutProvider');
  return value;
}
