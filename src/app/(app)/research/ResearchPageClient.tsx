'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { MarkdownLite } from '@/components/MarkdownLite';
import { InfoPopover } from '@/components/common/InfoPopover';
import { SymbolCombobox } from '@/components/research/SymbolCombobox';
import { ThemeCombobox } from '@/components/research/ThemeCombobox';
import { ReportActions } from '@/components/research/ReportActions';
import { ReportBlocks } from '@/components/research/blocks/ReportBlocks';
import { CompanyReportView } from '@/components/research/report/CompanyReportView';
import { ExportMenu } from '@/components/research/report/ExportMenu';
import { useCompanyReport } from '@/components/research/report/useCompanyReport';
import type { ResearchBlock } from '@/lib/research/blocks';
import type { SuggestedNote } from '@/lib/research/saveNote';
import { partialReport } from '@/lib/research/report/partial';
import { InlineKeySetup } from '@/components/ai/InlineKeySetup';
import styles from './page.module.css';

type Tab = 'company' | 'theme' | 'portfolio' | 'comparison';

const TABS: { id: Tab; label: string }[] = [
  { id: 'company', label: 'Company' },
  { id: 'theme', label: 'Theme' },
  { id: 'portfolio', label: 'Portfolio' },
  { id: 'comparison', label: 'Compare' },
];

/** One-click rival baskets under the Compare fields. */
const PRESETS: readonly { label: string; symbols: readonly string[] }[] = [
  { label: 'Jio vs Airtel vs Vi', symbols: ['JPL', 'BHARTIARTL', 'IDEA'] },
  { label: 'HDFC Bank vs ICICI vs SBI', symbols: ['HDFCBANK', 'ICICIBANK', 'SBIN'] },
  { label: 'TCS vs Infosys vs HCLTech', symbols: ['TCS', 'INFY', 'HCLTECH'] },
  { label: 'HAL vs BEL vs Mazagon Dock', symbols: ['HAL', 'BEL', 'MAZDOCK'] },
];

interface Report {
  content: string;
  /** The model's prose (markdown); the figures are in `blocks`. */
  summary?: string;
  blocks?: ResearchBlock[];
  /** How "Save to Notes" files this report. */
  note?: SuggestedNote;
  model: string;
  generatedAt: string;
}

/** Cards, charts and tables first, then the prose, then the thesis cards. A report without blocks is plain markdown. */
function ReportBody({ report }: { readonly report: Report }) {
  const blocks = report.blocks ?? [];
  const figures = blocks.filter((b) => b.type !== 'thesis_bento');
  const thesis = blocks.filter((b) => b.type === 'thesis_bento');
  if (blocks.length === 0) return <MarkdownLite text={report.content} className={styles.brief} />;
  return (
    <div className={styles.reportStack}>
      <ReportBlocks blocks={figures} />
      {report.summary && <MarkdownLite text={report.summary} className={styles.brief} />}
      <ReportBlocks blocks={thesis} />
    </div>
  );
}

export function ResearchPageClient() {
  const [tab, setTab] = useState<Tab>('company');
  const [symbol, setSymbol] = useState('');
  const [theme, setTheme] = useState('');
  const [compare, setCompare] = useState<string[]>(['', '']);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [noKey, setNoKey] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  const company = useCompanyReport();
  const sector = useCompanyReport('/api/research/sector-report', 'theme');
  const portfolio = useCompanyReport('/api/research/portfolio-report', 'portfolio');
  const comparison = useCompanyReport('/api/research/compare-report', 'symbols');
  // Every tab shows a streamed chapter report and keeps its own.
  const stream = tab === 'theme' ? sector : tab === 'portfolio' ? portfolio : tab === 'comparison' ? comparison : company;
  const streamed = true;
  const kind = tab === 'theme' ? 'sector' : tab === 'portfolio' ? 'portfolio' : tab === 'comparison' ? 'compare' : 'company';
  // A report that stopped early can still be saved and exported with the chapters that arrived (#745).
  const partial = stream.endedAt ? partialReport(stream.state, kind, stream.endedAt) : null;
  const finished = stream.state.done ?? partial;
  const companyRunning = company.phase === 'running' || sector.phase === 'running' || portfolio.phase === 'running' || comparison.phase === 'running';

  const subjectFor = (themeText: string = theme): Record<string, unknown> | null => {
    if (tab === 'company') return symbol.trim() ? { type: 'company', symbol: symbol.trim().toUpperCase() } : null;
    if (tab === 'theme') return themeText.trim().length >= 2 ? { type: 'theme', text: themeText.trim() } : null;
    if (tab === 'portfolio') return { type: 'portfolio' };
    const syms = compare.map((s) => s.trim().toUpperCase()).filter(Boolean);
    return syms.length >= 2 ? { type: 'comparison', symbols: syms } : null;
  };

  const run = async (themeText?: string) => {
    const subject = subjectFor(themeText);
    if (!subject || busy || companyRunning) {
      if (!subject) setError('Fill in the field(s) above first.');
      return;
    }
    if (subject.type === 'comparison') {
      setError(null);
      setNoKey(false);
      await comparison.start(subject.symbols as string[]);
      return;
    }
    if (subject.type === 'company' || subject.type === 'theme' || subject.type === 'portfolio') {
      // A company, a theme or the portfolio gets the multi-chapter report, streamed as it is written.
      setError(null);
      setNoKey(false);
      if (subject.type === 'company') await company.start(String(subject.symbol));
      else if (subject.type === 'theme') await sector.start(String(subject.text));
      else await portfolio.start('');
      return;
    }
    setBusy(true);
    setError(null);
    setNoKey(false);
    setReport(null);
    try {
      const res = await fetch('/api/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject }),
      });
      const data = (await res.json().catch(() => null)) as
        | { success: boolean; data?: Report; error?: string }
        | null;
      if (!res.ok || !data?.success || !data.data) {
        if (data?.error === 'no_ai_key') setNoKey(true);
        else setError(data?.error ?? 'Could not generate the brief. Try again shortly.');
        return;
      }
      setReport(data.data);
    } catch {
      setError('Could not generate the brief. Try again shortly.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.pageRoot}>
      <p className={styles.eyebrow}>Research</p>
      <div className={styles.titleRow}>
        <h1 className={styles.h1}>Research brief</h1>
        <InfoPopover label="About the research brief">
          <p>
            A longer, structured read on a company, a theme, your whole portfolio, or a head-to-head,
            synthesised from fundamentals, filings, and indexed news. Neutral, never a buy/sell call.
            Not saved: generate a fresh one whenever, or paste it into a <Link href="/notes">note</Link> to
            keep it.
          </p>
        </InfoPopover>
      </div>
      <div className={`${styles.card} ${styles.searchCard}`}>
        <div className={styles.tabs}>
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={styles.tab}
              data-active={tab === t.id}
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className={styles.form}>
          {tab === 'company' && (
            <div>
              <label className={styles.fieldLabel} htmlFor="r-symbol">
                Company (NSE symbol or name)
              </label>
              <SymbolCombobox
                id="r-symbol"
                label="NSE symbol or company name"
                value={symbol}
                onChange={setSymbol}
                onSubmit={() => run()}
                placeholder="RELIANCE, or a company name"
              />
            </div>
          )}

          {tab === 'theme' && (
            <div>
              <label className={styles.fieldLabel} htmlFor="r-theme">
                Theme or sector
              </label>
              <ThemeCombobox id="r-theme" value={theme} onChange={setTheme} onSubmit={run} />
            </div>
          )}

          {tab === 'portfolio' && (
            <p className={styles.hint}>A forensic review of your holdings: what carried the result, why each loser is down, what the book is exposed to, and how far it has tended to swing. It adds to the Portfolio page and does not repeat it.</p>
          )}

          {tab === 'comparison' && (
            <div>
              <label className={styles.fieldLabel}>Symbols to compare (2–4)</label>
              <div className={styles.compareRow}>
                {compare.map((val, i) => (
                  <SymbolCombobox
                    key={i}
                    id={`r-compare-${i}`}
                    label={`Company ${i + 1} to compare`}
                    value={val}
                    onChange={(next) => setCompare(compare.map((c, j) => (j === i ? next : c)))}
                    placeholder={i === 0 ? 'TCS' : i === 1 ? 'INFY' : 'WIPRO'}
                  />
                ))}
                {compare.length < 4 && (
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => setCompare([...compare, ''])}
                  >
                    + symbol
                  </button>
                )}
              </div>
              <div className={styles.presetRow} role="group" aria-label="Rival comparisons">
                <span className={styles.presetLabel}>Try</span>
                {PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    className={styles.preset}
                    disabled={companyRunning}
                    onClick={() => {
                      setCompare([...p.symbols]);
                      setError(null);
                      setNoKey(false);
                      void comparison.start([...p.symbols]);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {(noKey || (streamed && stream.failure?.noKey)) && (
            <div className={styles.hint}>
              <InlineKeySetup
                benefit="so Mitra can write this. It stays on this deployment and MarketMitra charges nothing."
                onSaved={() => setNoKey(false)}
              />
            </div>
          )}
          {error && <p className={styles.error}>{error}</p>}
          {streamed && stream.failure && !stream.failure.noKey && <p className={styles.error}>{stream.failure.message}</p>}

          <div className={styles.formActions}>
            <button type="button" className={styles.btnPrimary} onClick={() => run()} disabled={busy || companyRunning}>
              {busy || companyRunning ? 'Researching…' : streamed ? (stream.state.name ? 'Regenerate report' : 'Generate report') : report ? 'Regenerate' : 'Generate brief'}
            </button>
          </div>
        </div>
      </div>

      {busy && !streamed && <p className={styles.loading}>Gathering data and writing the brief — this can take a minute.</p>}
      {streamed && stream.phase === 'running' && !stream.state.name && <p className={styles.loading}>{tab === 'theme' ? 'Gathering the listed companies in this theme…' : tab === 'portfolio' ? 'Gathering your holdings and their figures…' : tab === 'comparison' ? 'Gathering the figures for each company…' : 'Gathering the data held for this company…'}</p>}

      {streamed && stream.state.name && (
        <div className={`${styles.card} ${styles.reportCard}`} ref={reportRef}>
          <ReportActions
            report={finished ? { content: finished.content, model: finished.model, generatedAt: finished.generatedAt, note: finished.note } : { content: '', model: '', generatedAt: '' }}
            printRef={reportRef}
            exportControl={
              <ExportMenu
                chapters={partial?.chapters ?? Object.values(stream.state.chapters)}
                meta={finished && stream.state.symbol && stream.state.name ? { kind, symbol: stream.state.symbol, name: stream.state.name, generatedAt: finished.generatedAt, model: finished.model } : null}
              />
            }
          />
          <CompanyReportView state={stream.state} running={stream.phase === 'running'} />
          {stream.state.error && <p className={styles.error}>{stream.state.error}</p>}
          {stream.state.done && (
            <p className={styles.reportMeta}>
              AI-generated ({stream.state.done.model}) · {new Date(stream.state.done.generatedAt).toLocaleString()} · This is a synthesis of public data, not investment advice
            </p>
          )}
        </div>
      )}

      {!streamed && report && !busy && (
        <div className={`${styles.card} ${styles.reportCard}`} ref={reportRef}>
          <ReportActions report={report} printRef={reportRef} />
          <ReportBody report={report} />
          <p className={styles.reportMeta}>
            AI-generated ({report.model}) · {new Date(report.generatedAt).toLocaleString()} · not
            investment advice
          </p>
        </div>
      )}
    </div>
  );
}
