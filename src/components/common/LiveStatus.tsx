import type { ReactNode } from 'react';

interface LiveStatusProps {
  /** The message; nothing (or an empty string) when there is none. */
  readonly children?: ReactNode;
  /** How the message looks. Leave out to announce it without showing it. */
  readonly className?: string;
  readonly as?: 'p' | 'span';
}

/**
 * Where async results are announced. Keep it mounted and change its text: screen readers often miss a live region
 * that is added together with its message. While empty it takes no space.
 */
export function LiveStatus({ children, className, as: Tag = 'p' }: LiveStatusProps) {
  return (
    <Tag role="status" className={children && className ? className : 'sr-only'}>
      {children}
    </Tag>
  );
}
