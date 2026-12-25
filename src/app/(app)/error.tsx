'use client';

import { ErrorFallback } from '@/components/common/ErrorFallback';

/** Catches a crash inside any app page; the sidebar and header stay. */
export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorFallback digest={error.digest} onRetry={retry} />;
}
