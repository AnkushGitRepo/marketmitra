'use client';

import { LiveStatus } from '@/components/common/LiveStatus';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NewsFilters, type NewsView } from '@/components/news/NewsFilters';
import { StoryCard } from '@/components/news/StoryCard';
import type { NewsItem, NewsPage, NewsSentiment } from '@/lib/dashboard/newsApi';
import { applyRescoredTones, filterByTopic, pickHero, rescoreBatch } from '@/lib/news/feed';
import type { NewsTopic } from '@/lib/news/topics';
import styles from './page.module.css';

interface NewsFeedClientProps {
  initial: NewsPage;
  holdingSymbols: string[];
}

const PAGE_SIZE = 50;
/** Stories revealed at a time; more are shown from what is already loaded before another request is made. */
const REVEAL = 20;
/** The most headlines one re-read covers (the route's limit). */
const RESCORE_MAX = 30;

interface RescoreResponse {
  readonly success: boolean;
  readonly error: string | null;
  readonly data: { readonly tones: ReadonlyArray<{ readonly id: string; readonly sentiment: NewsSentiment }>; readonly requested: number } | null;
}

const RESCORE_ERRORS: Readonly<Record<string, string>> = {
  no_gemini_key: 'Add a Google Gemini key in Settings to re-read the tone with Gemini.',
  rate_limited: 'Gemini is rate limiting your key. Try again in a minute.',
  invalid_key: 'Gemini rejected your key. Check it in Settings.',
  unavailable: 'Your Gemini key cannot use the Decision model yet.',
};

async function fetchPage(view: NewsView, symbols: string[], cursor: string | null): Promise<NewsPage> {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (view === 'holdings') params.set('symbols', symbols.join(','));
  if (cursor) params.set('cursor', cursor);
  const res = await fetch(`/api/news?${params.toString()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`news ${res.status}`);  // an error is not an empty feed: the caller shows it and keeps its cursor
  return (await res.json()) as NewsPage;
}

export function NewsFeedClient({ initial, holdingSymbols }: NewsFeedClientProps) {
  const [view, setView] = useState<NewsView>('all');
  const [topic, setTopic] = useState<NewsTopic | null>(null);
  const [items, setItems] = useState<NewsItem[]>(initial.items);
  const [cursor, setCursor] = useState<string | null>(initial.next_cursor);
  const [loading, setLoading] = useState(false);
  const [visible, setVisible] = useState(REVEAL);
  const [error, setError] = useState<string | null>(null);
  const [rescored, setRescored] = useState<Readonly<Record<string, NewsSentiment>>>({});
  /** Headlines already sent for a re-read, with or without a confident reading. */
  const [alreadyRead, setAlreadyRead] = useState<ReadonlySet<string>>(new Set());
  const [rescoring, setRescoring] = useState(false);
  const [rescoreNote, setRescoreNote] = useState<string | null>(null);

  const held = useMemo(() => new Set(holdingSymbols.map((s) => s.toUpperCase())), [holdingSymbols]);

  // Only the newest request may write: switching view while a page is loading must not append the old view's page.
  const latestRequest = useRef(0);

  const load = useCallback(
    async (nextView: NewsView, nextCursor: string | null, replace: boolean): Promise<boolean> => {
      const requestId = ++latestRequest.current;
      setLoading(true);
      setError(null);
      try {
        const page = await fetchPage(nextView, holdingSymbols, nextCursor);
        if (requestId !== latestRequest.current) return false;
        setItems((prev) => (replace ? page.items : [...prev, ...page.items]));
        setCursor(page.next_cursor);
        return true;
      } catch {
        if (requestId === latestRequest.current) setError('Could not load the news. Try again in a moment.');
        return false;
      } finally {
        if (requestId === latestRequest.current) setLoading(false);
      }
    },
    [holdingSymbols]
  );

  // Reload from scratch when the view changes (not on first mount: `initial` covers "all"). A ref, not state, so this does not setState in an effect body.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    void load(view, null, true);
  }, [view, load]);

  const matching = useMemo(() => filterByTopic(items, topic), [items, topic]);
  const visibleItems = useMemo(() => matching.slice(0, visible), [matching, visible]);
  const shown = useMemo(() => applyRescoredTones(visibleItems, rescored), [visibleItems, rescored]);
  const hero = pickHero(shown);
  const rest = hero ? shown.filter((i) => i.url !== hero.url) : shown;
  const hasMoreLoaded = matching.length > visible;

  const showMore = () => {
    if (loading) return;
    if (hasMoreLoaded) setVisible((v) => v + REVEAL);
    else void load(view, cursor, false).then((ok) => { if (ok) setVisible((v) => v + REVEAL); });
  };

  const rescore = async () => {
    const unread = rescoreBatch(visibleItems, alreadyRead, RESCORE_MAX);
    if (unread.length === 0) {
      setRescoreNote('Gemini has already read every headline on screen.');
      return;
    }
    setRescoring(true);
    setRescoreNote(null);
    try {
      const batch = unread.map((i) => ({ id: i.url, title: i.title, summary: i.summary }));
      const res = await fetch('/api/insights/news-tone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: batch }) });
      const json = (await res.json().catch(() => null)) as RescoreResponse | null;
      if (!res.ok || !json?.success || !json.data) {
        setRescoreNote(RESCORE_ERRORS[json?.error ?? ''] ?? 'Could not re-read the tone right now. Try again in a moment.');
        return;
      }
      const next = Object.fromEntries(json.data.tones.map((t) => [t.id, t.sentiment]));
      setRescored((prev) => ({ ...prev, ...next }));
      setAlreadyRead((prev) => new Set([...prev, ...batch.map((i) => i.id)]));
      setRescoreNote(`Re-read ${json.data.requested} headlines with Gemini. ${json.data.tones.length} got a confident reading; the rest keep the feed's tone.`);
    } catch {
      setRescoreNote('Could not re-read the tone. Check your connection and try again.');
    } finally {
      setRescoring(false);
    }
  };

  return (
    <>
      <NewsFilters view={view} topic={topic} holdingsCount={holdingSymbols.length} onView={(v) => { setView(v); setVisible(REVEAL); }} onTopic={(t) => { setTopic(t); setVisible(REVEAL); }} />

      {shown.length > 0 && (
        <div className={styles.toneBar}>
          <button type="button" className={styles.toneButton} onClick={() => void rescore()} disabled={rescoring}>
            {rescoring ? 'Reading…' : 'Re-read tone with Gemini'}
          </button>
          <span className={styles.toneNote} role="status">
            {rescoreNote ?? 'Tone badges come from a word-based score. Gemini sends the headlines on screen to Google using your own key.'}
          </span>
        </div>
      )}

      {view === 'holdings' && holdingSymbols.length > 10 && (
        <p className={styles.toneNote}>Showing news for your first 10 holdings.</p>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {shown.length === 0 && error ? null : shown.length === 0 ? (
        <p className={styles.empty}>
          {loading
            ? 'Loading…'
            : view === 'holdings'
              ? 'No recent news for your holdings.'
              : topic
                ? 'No stories on this topic in the headlines loaded so far. Try Load more, or pick All.'
                : 'No stories yet. Check back shortly.'}
        </p>
      ) : (
        <ul className={styles.stories}>
          {hero && <StoryCard key={hero.url} item={hero} heldSymbols={held} hero rescored={hero.url in rescored} />}
          {rest.map((item) => (
            <StoryCard key={item.url} item={item} heldSymbols={held} rescored={item.url in rescored} />
          ))}
        </ul>
      )}

      <LiveStatus>{loading ? 'Loading stories…' : `${shown.length} ${shown.length === 1 ? 'story' : 'stories'} shown`}</LiveStatus>

      {(hasMoreLoaded || cursor) ? (
        <button type="button" className={styles.loadMore} onClick={showMore} aria-busy={loading} aria-disabled={loading}>
          {loading ? 'Loading…' : error ? 'Try again' : 'Load more'}
        </button>
      ) : (
        !loading && !error && shown.length > 0 && (
          <p className={styles.endOfFeed}>
            You&rsquo;re caught up — showing all {shown.length} {shown.length === 1 ? 'story' : 'stories'}.
          </p>
        )
      )}
    </>
  );
}
