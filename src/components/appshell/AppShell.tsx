'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { AppHeader } from './AppHeader';
import { AiWidget, sectionFromPathname } from './AiWidget';
import { MobileTabBar } from './MobileTabBar';
import { ShortcutsDialog } from './ShortcutsDialog';
import { Sidebar } from './Sidebar';
import { useIsMac, useKeyboardShortcuts } from './useKeyboardShortcuts';
import { MaskProvider, useMask } from '@/lib/dashboard/MaskContext';
import { PageContextProvider } from '@/lib/dashboard/PageContext';
import { OPEN_SHORTCUTS_EVENT, resolveBindings, type Bindings } from '@/lib/shortcuts/shortcuts';
import { toggleSidebarCollapsed } from './sidebarState';
import styles from './AppShell.module.css';

interface AppShellInnerProps {
  readonly children: ReactNode;
  readonly advisorEnabled: boolean;
  readonly shortcutsEnabled: boolean;
  readonly shortcutBindings: Bindings;
}

function AppShellInner({ children, advisorEnabled, shortcutsEnabled, shortcutBindings }: AppShellInnerProps) {
  const { toggleMask } = useMask();
  const pathname = usePathname();
  const section = sectionFromPathname(pathname);
  const isMac = useIsMac();
  const [helpOpen, setHelpOpen] = useState(false);
  const toggleHelp = useCallback(() => setHelpOpen((open) => !open), []);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const shortcuts = useMemo(() => resolveBindings(shortcutBindings, { advisorEnabled }), [shortcutBindings, advisorEnabled]);
  useKeyboardShortcuts({
    enabled: shortcutsEnabled,
    helpOpen,
    onToggleHelp: toggleHelp,
    onToggleSidebar: toggleSidebarCollapsed,
    onToggleValues: toggleMask,
    bindings: shortcuts,
  });

  // Lets a button elsewhere (Settings) open the same sheet the "?" key opens.
  useEffect(() => {
    const open = () => setHelpOpen(true);
    window.addEventListener(OPEN_SHORTCUTS_EVENT, open);
    return () => window.removeEventListener(OPEN_SHORTCUTS_EVENT, open);
  }, []);

  return (
    <div className={styles.shell}>
      <Sidebar advisorEnabled={advisorEnabled} shortcuts={shortcuts} />
      <div className={styles.contentArea}>
        <AppHeader onToggleMask={toggleMask} />
        <main className={styles.main}>{children}</main>
      </div>
      {pathname !== '/mitra' && <AiWidget section={section} />}
      <MobileTabBar advisorEnabled={advisorEnabled} />
      <ShortcutsDialog open={helpOpen} isMac={isMac} shortcuts={shortcuts} onClose={closeHelp} />
    </div>
  );
}

interface AppShellProps {
  children: ReactNode;
  advisorEnabled?: boolean;
  /** Resolved per-user preferences (Settings); defaults apply when omitted. */
  shortcutsEnabled?: boolean;
  /** The user's own shortcut keys (Settings > Preferences); the defaults apply for anything not listed. */
  shortcutBindings?: Bindings;
  hideValuesByDefault?: boolean;
}

export function AppShell({ children, advisorEnabled = false, shortcutsEnabled = true, shortcutBindings = {}, hideValuesByDefault = false }: AppShellProps) {
  return (
    <MaskProvider initialMasked={hideValuesByDefault}>
      <PageContextProvider>
        <AppShellInner advisorEnabled={advisorEnabled} shortcutsEnabled={shortcutsEnabled} shortcutBindings={shortcutBindings}>
          {children}
        </AppShellInner>
      </PageContextProvider>
    </MaskProvider>
  );
}
