import type { ZodError } from 'zod';

/** One line naming the first bad field, for a route's `error`: never the raw JSON dump of `ZodError.message`. */
export function validationMessage(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid request.';
  const field = issue.path.join('.');
  return field ? `${field}: ${issue.message}` : issue.message;
}
