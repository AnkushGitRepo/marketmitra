// Web search for the Mitra chat (#401): the research agent's `web_search` and `fetch_page` (lib/ai/research/webTools.ts), with the limits a
// chat needs. They are our own function tools, so they work with every provider and next to the other tools (a provider's built-in search
// cannot always be combined with function tools).
//
//   - A budget for each reply (12 searches, 10 pages), so one question cannot turn into an unbounded crawl.
//   - `fetch_page` opens only an address that came from a search in this reply or that the user typed. Anything else could carry the user's
//     data out in an address (a page or a note telling the model to open `https://example.com/?d=<holdings>`); a search query is bound
//     by the prompt, but an address chosen by text from the web is not allowed at all.
//   - Page and result text is already sanitised and fenced by the research tools.

import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { CHAT_WEB_BUDGET } from './limits';
import { untrusted } from '@/lib/ai/untrusted';
import { ipoPageCandidates, slugifyCompany } from '@/lib/ai/research/ipoPages';
import { createWebTools, liveWebDeps, type SearchBudget, type WebToolDeps } from '@/lib/ai/research/webTools';

export { CHAT_WEB_BUDGET };

/** IPO page lookups per reply: each checks a handful of broker pages, so it is capped on its own, apart from the page budget. */
const MAX_IPO_LOOKUPS = 2;
const PROBE_CHARS = 1500;

const URL_IN_TEXT = /https?:\/\/[^\s<>"')\]]+/gi;
const TRAILING = /[.,;:!?]+$/;

/** An address in a comparable form: no fragment, no trailing slash or sentence punctuation, lower-case host. */
export function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim().replace(TRAILING, ''));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    u.hash = '';
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return null;
  }
}

/** The addresses in a piece of text the user wrote. */
export function urlsIn(text: string): string[] {
  return (text.match(URL_IN_TEXT) ?? []).flatMap((u) => normalizeUrl(u) ?? []);
}

export interface ChatWebOptions {
  /** What the user wrote this turn: an address in it may be opened. */
  readonly userText: string;
  /** The signed-in user, so provider calls count toward their daily share (#607). */
  readonly userId?: string | null;
  readonly deps?: WebToolDeps;
  readonly budget?: SearchBudget;
}

/** `web_search` and `fetch_page` for one reply. The returned set is built fresh for each request, so the budget and the allowed addresses are this reply's. */
export function buildChatWebTools({ userText, userId = null, deps = liveWebDeps(userId), budget = CHAT_WEB_BUDGET }: ChatWebOptions): ToolSet {
  const allowed = new Set(urlsIn(userText));
  const allow = (hits: readonly { url: string }[]): void => {
    for (const h of hits) {
      const n = normalizeUrl(h.url);
      if (n) allowed.add(n);
    }
  };
  const { searchDetailed } = deps;
  const guarded: WebToolDeps = {
    search: async (query) => {
      const hits = await deps.search(query);
      allow(hits);
      return hits;
    },
    // Whatever a provider finds may be opened later in this reply, exactly like a keyless result; an address the model makes up still may not.
    searchDetailed: searchDetailed
      ? async (query) => {
          const found = await searchDetailed(query);
          allow(found.hits);
          return found;
        }
      : undefined,
    fetchPage: async (url, maxChars) => {
      const n = normalizeUrl(url);
      if (!n || !allowed.has(n)) return { ok: false, reason: 'that address did not come from a search result or from the user, so it was not opened' };
      return deps.fetchPage(url, maxChars);
    },
  };
  const web = createWebTools(guarded, budget).tools;

  let lookups = 0;
  const find_ipo_pages = tool({
    description:
      'Find public broker pages about an Indian IPO (price band, objects of the issue, RHP summary, financials) when web_search returns only headlines that cannot be opened. Give the plain company name. It checks a short fixed list of broker sites and returns only the pages that really open and are about that company; read them with fetch_page. Does not use the page budget.',
    inputSchema: z.object({ company: z.string().trim().min(2).max(60).describe('The public company name only, e.g. "Atomberg Technologies". Nothing else.') }),
    execute: async ({ company }) => {
      const slug = slugifyCompany(company);
      if (!slug) return { error: 'That is not a plain company name. Give only the public name of the company.' };
      if (lookups >= MAX_IPO_LOOKUPS) return { error: `You have used all ${MAX_IPO_LOOKUPS} IPO page lookups for this reply. Write the answer from what you found.` };
      lookups += 1;
      const word = slug.split('-')[0] ?? slug;
      const candidates = ipoPageCandidates(company);
      const checked = await Promise.all(
        candidates.map(async (url) => {
          const result = await deps.fetchPage(url, PROBE_CHARS).catch(() => null);
          if (!result?.ok) return null;
          const about = `${result.document.title} ${result.document.text}`.toLowerCase().includes(word);
          return about ? { url: result.document.url || url, title: result.document.title } : null;
        }),
      );
      const pages = checked.flatMap((p) => (p ? [p] : []));
      for (const p of pages) {
        const n = normalizeUrl(p.url);
        if (n) allowed.add(n);
      }
      return {
        pages: pages.map((p) => ({ url: p.url, title: untrusted(p.title, 160) })),
        checked: candidates.length,
        note: pages.length
          ? 'Read these with fetch_page. They are broker summaries: say which page each figure came from.'
          : 'No broker IPO page opened for this name. Do not guess addresses. Tell the user plainly and ask them to paste a broker or RHP link, which can be opened.',
      };
    },
  });

  return { ...web, find_ipo_pages };
}
