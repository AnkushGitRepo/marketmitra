/** Whether the desktop sidebar is collapsed. One source of truth shared by the sidebar buttons and the `[` shortcut. */
const COLLAPSE_KEY = 'mm-sidebar-collapsed';

// Read through useSyncExternalStore (not useState + useEffect) so localStorage cannot cause a hydration-mismatch flash.
export function subscribeSidebarCollapsed(onStoreChange: () => void): () => void {
  window.addEventListener('storage', onStoreChange);
  return () => window.removeEventListener('storage', onStoreChange);
}

export function getSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

export function getServerSidebarCollapsed(): boolean {
  return false;
}

/** Flips the saved state and tells every subscriber (a `storage` event is not fired in the tab that wrote it). */
export function toggleSidebarCollapsed(): void {
  try {
    localStorage.setItem(COLLAPSE_KEY, getSidebarCollapsed() ? '0' : '1');
    window.dispatchEvent(new StorageEvent('storage', { key: COLLAPSE_KEY }));
  } catch {
    // Best-effort persistence only.
  }
}
