'use client';

import { useState } from 'react';
import { getPublicLogoDevToken, providerLogoUrl, type ProviderLogoKind } from '@/lib/ai/providerLogos';
import styles from './ProviderLogo.module.css';

export type { ProviderLogoKind };

interface ProviderLogoProps {
  readonly provider: ProviderLogoKind;
  readonly size?: number;
  /** `'brand'` applies provider accent tint; `'mono'` inherits `currentColor`. */
  readonly tone?: 'brand' | 'mono';
  /** Wraps the mark in a soft pill/tile background when true. */
  readonly framed?: boolean;
  readonly className?: string;
}

function renderMark(provider: ProviderLogoKind) {
  switch (provider) {
    case 'gemini':
      // 4-point Gemini sparkle
      return (
        <path
          d="M12 2.2c.6 5.2 4.6 9.2 9.8 9.8-5.2.6-9.2 4.6-9.8 9.8-.6-5.2-4.6-9.2-9.8-9.8 5.2-.6 9.2-4.6 9.8-9.8Z"
          fill="currentColor"
        />
      );
    case 'openai':
      // Hexagonal bloom knot
      return (
        <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M12 3.2 18.8 7.1v7.8L12 18.8l-6.8-3.9V7.1L12 3.2Z" />
          <path d="M12 7.2v9.6M7.8 9.6l8.4 4.8M16.2 9.6l-8.4 4.8" />
        </g>
      );
    case 'anthropic':
      // Terracotta sunburst / twin angled pillars
      return (
        <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none">
          <path d="M12 3v4.2M12 16.8V21M4.2 7.5l3.6 2.1M16.2 14.4l3.6 2.1M19.8 7.5l-3.6 2.1M7.8 14.4l-3.6 2.1" />
          <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
        </g>
      );
    case 'openrouter':
      // Branching router nodes
      return (
        <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <circle cx="5.5" cy="12" r="2" fill="currentColor" stroke="none" />
          <circle cx="18.5" cy="6.5" r="2" fill="currentColor" stroke="none" />
          <circle cx="18.5" cy="17.5" r="2" fill="currentColor" stroke="none" />
          <path d="M7.5 12h3.5l5.5-5.5M11 12l5.5 5.5" />
        </g>
      );
    case 'groq':
      // Geometric speed hex-bolt
      return (
        <path
          d="M13.5 2.8 5.8 13.2h5.3l-.6 8 7.7-10.4h-5.3l.6-8Z"
          fill="currentColor"
        />
      );
    case 'mistral':
      // Stacked geometric M blocks
      return (
        <g fill="currentColor">
          <rect x="3.5" y="5" width="3.4" height="3.4" rx="0.6" />
          <rect x="17.1" y="5" width="3.4" height="3.4" rx="0.6" />
          <rect x="3.5" y="9.8" width="6.8" height="3.4" rx="0.6" />
          <rect x="13.7" y="9.8" width="6.8" height="3.4" rx="0.6" />
          <rect x="3.5" y="14.6" width="3.4" height="4.4" rx="0.6" />
          <rect x="10.3" y="14.6" width="3.4" height="4.4" rx="0.6" />
          <rect x="17.1" y="14.6" width="3.4" height="4.4" rx="0.6" />
        </g>
      );
    case 'deepseek':
      // Geometric wave crest
      return (
        <path
          d="M3.5 14.5c2.2-5 6.2-8.2 10.6-8.2 3.2 0 5.4 1.8 6.4 4.2-2-.6-3.8-.3-5.2.9-1.6 1.4-2.1 3.5-4.3 5.2-2.2 1.7-5.5 1.3-7.5-2.1Z"
          fill="currentColor"
        />
      );
    case 'xai':
      // Diagonal slash X mark
      return (
        <g stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" fill="none">
          <path d="M5.5 5.5 18.5 18.5" />
          <path d="M18.5 5.5 13 11M11 13l-5.5 5.5" />
        </g>
      );
    case 'together':
      // Interlocking dual rings
      return (
        <g stroke="currentColor" strokeWidth="1.9" fill="none">
          <circle cx="9.2" cy="12" r="5" />
          <circle cx="14.8" cy="12" r="5" />
        </g>
      );
    case 'cerebras':
      // Neural wafer grid
      return (
        <g stroke="currentColor" strokeWidth="1.7" fill="none" strokeLinecap="round">
          <rect x="5.5" y="5.5" width="13" height="13" rx="2.6" />
          <path d="M9.5 5.5v13M14.5 5.5v13M5.5 9.5h13M5.5 14.5h13" />
        </g>
      );
    case 'sarvam':
      // Symmetric lotus / petal emblem
      return (
        <g fill="currentColor">
          <path d="M12 3.5c2.4 2.7 3.2 5.6 2.2 8.7-.6 1.8-1.4 3.2-2.2 4.3-.8-1.1-1.6-2.5-2.2-4.3C8.8 9.1 9.6 6.2 12 3.5Z" />
          <path d="M5.5 9.8c2.9.6 5.1 2.2 6.5 4.8-2.6 1.2-5.4.8-7.4-1.2-.8-.8-.2-3.8.9-3.6Z" opacity="0.82" />
          <path d="M18.5 9.8c-2.9.6-5.1 2.2-6.5 4.8 2.6 1.2 5.4.8 7.4-1.2.8-.8.2-3.8-.9-3.6Z" opacity="0.82" />
          <rect x="8" y="18.2" width="8" height="2" rx="1" />
        </g>
      );
    case 'auto':
      // Dual sparkle for Auto intelligent router
      return (
        <g fill="currentColor">
          <path d="M10.5 3.5c.4 3.8 3.2 6.6 7 7-3.8.4-6.6 3.2-7 7-.4-3.8-3.2-6.6-7-7 3.8-.4 6.6-3.2 7-7Z" />
          <path d="M18 14.5c.2 1.7 1.3 2.8 3 3-1.7.2-2.8 1.3-3 3-.2-1.7-1.3-2.8-3-3 1.7-.2 2.8-1.3 3-3Z" />
        </g>
      );
  }
}

/** Crisp Logo.dev brand logo with automatic inline SVG fallback when unconfigured or offline. */
export function ProviderLogo({ provider, size = 18, tone = 'brand', framed = false, className }: ProviderLogoProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const toneClass = tone === 'mono' ? styles.mono : styles[provider];
  const wrapperClass = framed ? styles.badge : styles.plain;
  const boxSize = framed ? size + 10 : size;

  const remoteUrl = providerLogoUrl(provider, getPublicLogoDevToken(), size);
  const showRemote = Boolean(remoteUrl) && failedUrl !== remoteUrl;

  return (
    <span
      className={`${wrapperClass} ${toneClass}${className ? ` ${className}` : ''}`}
      style={framed ? { width: boxSize, height: boxSize } : undefined}
      aria-hidden="true"
    >
      {showRemote && remoteUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={remoteUrl}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          className={styles.img}
          onError={() => setFailedUrl(remoteUrl)}
        />
      ) : (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          {renderMark(provider)}
        </svg>
      )}
    </span>
  );
}
