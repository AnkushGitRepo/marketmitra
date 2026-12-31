'use client';

import { useEffect } from 'react';
import { ErrorFallback } from '@/components/common/ErrorFallback';
import { reportClientError } from '@/lib/system/reportClientError';

/** Catches a crash inside any app page; the sidebar and header stay. */
export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => reportClientError(error, 'app'), [error]);
  return <ErrorFallback digest={error.digest} onRetry={retry} />;
}
