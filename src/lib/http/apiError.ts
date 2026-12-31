/** The standard error envelope, `{ success, data, error }`, for code that refuses a request before a route runs (#671). */
export function apiError(status: number, error: string): Response {
  return Response.json({ success: false, data: null, error }, { status });
}
