'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import { buildNavSections, isNavActive } from './navItems';
import { NAV_ICONS, ResearchIcon } from './NavIcons';
import { shortcutHintFor } from '@/lib/shortcuts/shortcuts';
import { Logo } from '@/components/landing/Logo';
import { useFloatingTip } from './useFloatingTip';
import styles from './Sidebar.module.css';

const COLLAPSE_KEY = 'mm-sidebar-collapsed';
// useSyncExternalStore (not useState+useEffect) so reading localStorage
// can't produce a hydration-mismatch flash — same pattern as CookieNotice.
function subscribe(onStoreChange: () => void) {
  window.addEventListener('storage', onStoreChange);
  return () => window.removeEventListener('storage', onStoreChange);
}
function getSnapshot() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}
function getServerSnapshot() {
  return false;
}

/** The same panel glyph as the Mitra chat list toggle; the left panel is shaded while the sidebar is open. */
function PanelIcon({ open }: { open: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="2.5" y="3.5" width="15" height="13" rx="3" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 3.5v13" stroke="currentColor" strokeWidth="1.6" />
      {open && <rect x="3.6" y="4.6" width="3.3" height="10.8" rx="1.4" fill="currentColor" opacity="0.25" />}
    </svg>
  );
}

export function Sidebar({ advisorEnabled = false }: { advisorEnabled?: boolean }) {
  const pathname = usePathname();
  const sections = buildNavSections(advisorEnabled);
  const collapsed = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  // A collapsed sidebar shows only icons, so each gets a tip with its name (#269).
  const { tip, tipProps: tipHandlers } = useFloatingTip({ place: 'right', enabled: collapsed });

  const toggleCollapsed = () => {
    try {
      const next = !collapsed;
      localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      window.dispatchEvent(new StorageEvent('storage', { key: COLLAPSE_KEY }));
    } catch {
      // Best-effort persistence only.
    }
  };

  return (
    <aside
      className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ''}`}
      data-app-sidebar
      aria-label="Main navigation"
    >
      <div className={styles.top}>
        {collapsed ? (
          // Collapsed: the logo is the expand button. Hovering or focusing it swaps the logo for the panel icon (Gemini-style).
          <button
            onClick={toggleCollapsed}
            className={styles.expandSlot}
            type="button"
            aria-expanded={false}
            aria-label="Expand sidebar"
            {...tipHandlers('Expand sidebar')}
          >
            <span className={styles.expandLogo}>
              <Logo size={26} showWordmark={false} />
            </span>
            <span className={styles.expandIcon}>
              <PanelIcon open={false} />
            </span>
          </button>
        ) : (
          <>
            <Link href="/dashboard" className={styles.brand} {...tipHandlers('MarketMitra', 'Go to the dashboard')}>
              <Logo size={26} showWordmark={false} />
              <span className={styles.brandName}>MarketMitra</span>
            </Link>
            <button
              onClick={toggleCollapsed}
              className={styles.collapseToggle}
              type="button"
              aria-expanded
              aria-label="Collapse sidebar"
            >
              <PanelIcon open />
            </button>
          </>
        )}
      </div>

      <nav className={styles.nav}>
        {sections.map((section) => (
          <div
            key={section.title}
            className={`${styles.section} ${section.pinnedToBottom ? styles.sectionPinned : ''}`}
            role="group"
            aria-labelledby={`nav-section-${section.title}`}
          >
            <p
              id={`nav-section-${section.title}`}
              className={`${styles.sectionTitle} ${collapsed ? styles.sectionTitleCollapsed : ''}`}
            >
              <span className={styles.sectionTitleText}>{section.title}</span>
            </p>
            {section.items.map((item) => {
              const Icon = NAV_ICONS[item.href as keyof typeof NAV_ICONS] ?? ResearchIcon;
              const active = isNavActive(pathname, item.href);
              const hint = shortcutHintFor(item.href);
              // Expanded, the label is on screen already: only the shortcut is worth a (native) tooltip.
              const tooltip = !collapsed && hint ? `${item.label} — ${hint}` : undefined;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`${styles.navItem} ${active ? styles.navItemActive : ''}`}
                  aria-current={active ? 'page' : undefined}
                  title={tooltip}
                  aria-label={collapsed ? item.label : undefined}
                  {...tipHandlers(item.label, hint ? `Shortcut: ${hint}` : undefined)}
                >
                  <span className={styles.navIcon}>
                    <Icon />
                  </span>
                  {!collapsed && <span className={styles.navLabel}>{item.label}</span>}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      {tip}
    </aside>
  );
}
