'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { MAP_BOX, layoutHeatmap } from '@/lib/heatmap/layout';
import { formatMetric, legendFor, toneFor } from '@/lib/heatmap/scale';
import { COLOR_LABEL, SIZE_LABEL, UNIVERSES, UNIVERSE_LABEL, type ColorKey, type Heatmap as HeatmapData, type SizeKey, type Universe } from '@/lib/heatmap/types';
import { HeatmapTable } from './HeatmapTable';
import styles from './Heatmap.module.css';

type View = 'map' | 'table';

const PHONE = '(max-width: 640px)';
const TIMEOUT_MS = 45_000;

const pct = (part: number, whole: number): string => `${whole > 0 ? (part / whole) * 100 : 0}%`;
const sizesFor = (universe: Universe): SizeKey[] => (Object.keys(SIZE_LABEL) as SizeKey[]).filter((k) => k !== 'value' || universe === 'holdings');

interface Loaded {
  readonly key: string;
  readonly data: HeatmapData | null;
  readonly error: string | null;
}

async function load(universe: Universe, signal: AbortSignal): Promise<HeatmapData> {
  const res = await fetch(`/api/markets/heatmap?universe=${universe}`, { signal });
  const body = (await res.json().catch(() => null)) as { data?: HeatmapData; error?: string } | null;
  if (!res.ok || !body?.data) throw new Error(body?.error ?? 'Market data could not be loaded.');
  return body.data;
}

export function Heatmap({ hasHoldings }: { readonly hasHoldings: boolean }) {
  const [universe, setUniverse] = useState<Universe>(hasHoldings ? 'holdings' : 'nifty50');
  const [chosenSize, setSize] = useState<SizeKey | null>(null);
  const [color, setColor] = useState<ColorKey>('changeD');
  const [view, setView] = useState<View | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const media = window.matchMedia(PHONE);
    const apply = () => setNarrow(media.matches);
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, []);

  const key = `${universe}:${attempt}`;
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(new Error('Loading took too long.')), TIMEOUT_MS);
    load(universe, controller.signal)
      .then((data) => setLoaded({ key, data, error: null }))
      .catch((err: unknown) => {
        // An abort without a reason is this effect being replaced, not a failure.
        if (controller.signal.aborted && !(controller.signal.reason instanceof Error && controller.signal.reason.message)) return;
        setLoaded({ key, data: null, error: err instanceof Error ? err.message : 'Market data could not be loaded.' });
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [universe, key]);

  const current = loaded?.key === key ? loaded : null;
  const size: SizeKey = chosenSize && sizesFor(universe).includes(chosenSize) ? chosenSize : universe === 'holdings' ? 'value' : 'marketCap';
  const shown: View = view ?? (narrow ? 'table' : 'map');
  const data = current?.data ?? null;
  const map = data ? layoutHeatmap(data.tiles, size) : null;
  const leftOut = [...(data?.missing ?? []), ...(shown === 'map' ? (map?.unsized ?? []) : [])];

  return (
    <section className={styles.card} aria-labelledby="heatmap-title">
      <div className={styles.head}>
        <h2 id="heatmap-title" className={styles.title}>Heatmap</h2>
        <div className={styles.views} role="group" aria-label="Heatmap view">
          {(['map', 'table'] as const).map((v) => (
            <button key={v} type="button" className={styles.view} aria-pressed={shown === v} onClick={() => setView(v)}>
              {v === 'map' ? 'Map' : 'Table'}
            </button>
          ))}
        </div>
      </div>

      <div className={styles.controls}>
        <label className={styles.field}>
          <span>Stocks</span>
          <select value={universe} onChange={(e) => setUniverse(e.target.value as Universe)}>
            {UNIVERSES.map((u) => <option key={u} value={u}>{UNIVERSE_LABEL[u]}</option>)}
          </select>
        </label>
        <label className={styles.field}>
          <span>Size by</span>
          <select value={size} onChange={(e) => setSize(e.target.value as SizeKey)}>
            {sizesFor(universe).map((k) => <option key={k} value={k}>{SIZE_LABEL[k]}</option>)}
          </select>
        </label>
        <label className={styles.field}>
          <span>Colour by</span>
          <select value={color} onChange={(e) => setColor(e.target.value as ColorKey)}>
            {(Object.keys(COLOR_LABEL) as ColorKey[]).map((k) => <option key={k} value={k}>{COLOR_LABEL[k]}</option>)}
          </select>
        </label>
      </div>

      {!current ? (
        <p className={styles.state} role="status">Loading {UNIVERSE_LABEL[universe]}…</p>
      ) : current.error ? (
        <div className={styles.state} role="alert">
          <p>{current.error}</p>
          <button type="button" className={styles.view} onClick={() => setAttempt(attempt + 1)}>Try again</button>
        </div>
      ) : data && data.tiles.length === 0 ? (
        <p className={styles.state}>
          {universe === 'holdings' && data.missing.length === 0 ? (
            <>You have no holdings yet. <Link href="/portfolio">Add them on the Portfolio page</Link> or pick Nifty 50 above.</>
          ) : (
            'No live prices came back. Try again in a minute.'
          )}
        </p>
      ) : data && map ? (
        <>
          {shown === 'table' ? (
            <HeatmapTable tiles={data.tiles} color={color} size={size} />
          ) : (
            <div className={styles.map} style={{ aspectRatio: `${MAP_BOX.width} / ${MAP_BOX.height}` }}>
              {map.sectors.map((s) => (
                <div key={s.item} className={styles.sector} style={{ left: pct(s.x, MAP_BOX.width), top: pct(s.y, MAP_BOX.height), width: pct(s.width, MAP_BOX.width), height: pct(s.height, MAP_BOX.height) }}>
                  <span className={styles.sectorName} title={s.item}>{s.item}</span>
                  <div className={styles.sectorTiles}>
                    {s.tiles.map(({ item, x, y, width, height }) => {
                      const value = formatMetric(color, item.metrics[color]);
                      const label = `${item.name} (${item.symbol}), ${COLOR_LABEL[color]} ${value}, price ₹${item.price.toLocaleString('en-IN')}`;
                      const inner = { width: s.width, height: s.tiles.reduce((max, t) => Math.max(max, t.y + t.height), 0) };
                      return (
                        <Link
                          key={item.symbol}
                          href={`/stock/${encodeURIComponent(item.symbol.toLowerCase())}`}
                          className={styles.tile}
                          data-tone={toneFor(color, item.metrics[color])}
                          style={{ left: pct(x, inner.width), top: pct(y, inner.height), width: pct(width, inner.width), height: pct(height, inner.height) }}
                          aria-label={label}
                          title={label}
                          prefetch={false}
                        >
                          <span className={styles.symbol}>{item.symbol}</span>
                          <span className={styles.value}>{value}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
          <ul className={styles.legend} aria-label={`Colour scale: ${COLOR_LABEL[color]}`}>
            {legendFor(color).map((l) => <li key={l.tone}><span className={styles.swatch} data-tone={l.tone} aria-hidden="true" />{l.label}</li>)}
          </ul>
          <p className={styles.note}>
            {size === 'marketCap' ? 'Tile size is market value, not the official index weight. ' : ''}
            {leftOut.length > 0 ? `Not shown, no data: ${leftOut.join(', ')}. ` : ''}
            Yahoo Finance data, may be delayed. “—” means the figure is not available.
          </p>
        </>
      ) : null}
    </section>
  );
}
