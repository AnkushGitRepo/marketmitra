// "No policy saved" and "the saved policy could not be read" are different answers (#758): treating the second as the
// first showed the preset in the form, and one Save then overwrote the real policy.

/** A policy is stored but no longer passes validation. */
export class PolicyUnreadableError extends Error {
  constructor() {
    super('Your saved policy no longer passes the current rules, so it was not applied.');
    this.name = 'PolicyUnreadableError';
  }
}

/** The response for a failed `getPolicy`: 409 for a stored policy that is invalid, 503 when the read itself failed. */
export function policyReadFailure(error: unknown): Response {
  const invalid = error instanceof PolicyUnreadableError;
  return Response.json(
    {
      success: false,
      data: null,
      error: invalid ? `${error.message} Open the Policy page to replace it.` : 'Could not read your saved policy. Nothing was changed; try again.',
    },
    { status: invalid ? 409 : 503 }
  );
}
