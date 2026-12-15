'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  DEFAULT_BINDINGS,
  IDLE_STATE,
  detectMac,
  isEditableTarget,
  resolveKey,
  type ChordState,
  type ResolvedShortcut,
} from '@/lib/shortcuts/shortcuts';

/** Marks the header search input so the shortcut can find it without prop plumbing. */
export const SEARCH_INPUT_ATTR = 'data-global-search';

const noopSubscribe = () => () => {};

/** Client-only platform check; the server snapshot is non-Mac so hydration stays consistent. */
export function useIsMac(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => detectMac({ platform: navigator.platform, userAgent: navigator.userAgent }),
    () => false,
  );
}

function focusSearch(): boolean {
  const input = document.querySelector<HTMLInputElement>(`[${SEARCH_INPUT_ATTR}]`);
  // offsetParent is null when the (desktop-only) header is hidden, e.g. on mobile.
  if (!input || input.offsetParent === null) return false;
  input.focus();
  input.select();
  return true;
}

interface UseKeyboardShortcutsOptions {
  /** Settings > Keyboard shortcuts can turn every shortcut off. */
  readonly enabled?: boolean;
  readonly helpOpen: boolean;
  readonly onToggleHelp: () => void;
  readonly onToggleSidebar: () => void;
  readonly onToggleValues: () => void;
  /** The shortcuts in force: defaults with the user's own keys applied. */
  readonly bindings?: readonly ResolvedShortcut[];
}

export function useKeyboardShortcuts({
  enabled = true,
  helpOpen,
  onToggleHelp,
  onToggleSidebar,
  onToggleValues,
  bindings = DEFAULT_BINDINGS,
}: UseKeyboardShortcutsOptions): void {
  const router = useRouter();
  const isMac = useIsMac();
  const chord = useRef<ChordState>(IDLE_STATE);
  // Latest props live in a ref so the window listener is attached once.
  const latest = useRef({ helpOpen, onToggleHelp, onToggleSidebar, onToggleValues, bindings, router, isMac });
  useEffect(() => {
    latest.current = { helpOpen, onToggleHelp, onToggleSidebar, onToggleValues, bindings, router, isMac };
  });

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      const { helpOpen: help, onToggleHelp: toggle, onToggleSidebar: sidebar, onToggleValues: values, bindings: keys, router: r, isMac: mac } = latest.current;

      const result = resolveKey(
        chord.current,
        {
          key: e.key,
          code: e.code,
          shiftKey: e.shiftKey,
          metaKey: e.metaKey,
          ctrlKey: e.ctrlKey,
          altKey: e.altKey,
          editable: isEditableTarget(e.target as HTMLElement | null),
          dialogOpen: document.querySelector('dialog[open]') !== null,
          helpOpen: help,
          isMac: mac,
        },
        Date.now(),
        keys,
      );
      chord.current = result.state;

      switch (result.action.type) {
        case 'focus-search':
          if (focusSearch()) e.preventDefault();
          break;
        case 'toggle-help':
          e.preventDefault();
          toggle();
          break;
        case 'toggle-sidebar':
          e.preventDefault();
          sidebar();
          break;
        case 'toggle-values':
          e.preventDefault();
          values();
          break;
        case 'navigate':
          e.preventDefault();
          r.push(result.action.href);
          break;
        case 'none':
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
