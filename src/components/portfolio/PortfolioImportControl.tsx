'use client';

import { useRef, useState, type ChangeEvent } from 'react';
import { ImportPreviewCard } from '@/components/appshell/ImportPreviewCard';
import { ACCEPTED_IMPORT_TYPES, uploadPortfolioImport } from '@/lib/portfolio-import/client';
import type { SkippedRow } from '@/lib/portfolio-import/extractStructured';
import type { ProposedChange } from '@/lib/portfolio-import/types';

export interface PortfolioImportPreview {
  readonly id: string;
  readonly changes: ProposedChange[];
  readonly warnings: string[];
  readonly skippedRows: SkippedRow[];
}

interface UsePortfolioImportResult {
  readonly reading: boolean;
  readonly error: string | null;
  readonly preview: PortfolioImportPreview | null;
  readonly openPicker: () => void;
  readonly fileInput: React.ReactNode;
  readonly dismissPreview: () => void;
  readonly clearError: () => void;
}

/** Manages picking a holdings file and reading it via /api/portfolio-import/extract for review before saving. */
export function usePortfolioImport(): UsePortfolioImportResult {
  const inputRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PortfolioImportPreview | null>(null);

  const handleChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow picking the same file again
    if (!file) return;

    setError(null);
    setReading(true);
    try {
      const result = await uploadPortfolioImport(file);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setPreview({
        id: crypto.randomUUID(),
        changes: result.changes,
        warnings: result.warnings,
        skippedRows: result.skippedRows,
      });
    } finally {
      setReading(false);
    }
  };

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept={ACCEPTED_IMPORT_TYPES}
      onChange={(e) => void handleChange(e)}
      style={{ display: 'none' }}
      aria-label="Import holdings from a file"
    />
  );

  return {
    reading,
    error,
    preview,
    openPicker: () => inputRef.current?.click(),
    fileInput,
    dismissPreview: () => setPreview(null),
    clearError: () => setError(null),
  };
}

interface PortfolioImportFeedbackProps {
  readonly reading: boolean;
  readonly error: string | null;
  readonly preview: PortfolioImportPreview | null;
  readonly onDone: () => void;
  readonly onDismissError: () => void;
  readonly noteClassName: string;
  readonly errorClassName: string;
  readonly wrapClassName: string;
  readonly dismissClassName: string;
}

/** Renders reading status, error message, or the mandatory review card inside the page flow. */
export function PortfolioImportFeedback({
  reading,
  error,
  preview,
  onDone,
  onDismissError,
  noteClassName,
  errorClassName,
  wrapClassName,
  dismissClassName,
}: PortfolioImportFeedbackProps) {
  if (!reading && !error && !preview) return null;

  return (
    <div className={wrapClassName}>
      {reading && (
        <p className={noteClassName} role="status">
          Reading your file…
        </p>
      )}
      {error && (
        <div className={errorClassName} role="alert">
          <span>{error}</span>
          <button type="button" className={dismissClassName} onClick={onDismissError} aria-label="Dismiss import error">
            ×
          </button>
        </div>
      )}
      {preview && (
        <ImportPreviewCard
          key={preview.id}
          changes={preview.changes}
          warnings={preview.warnings}
          skippedRows={preview.skippedRows}
          onDone={onDone}
        />
      )}
    </div>
  );
}
