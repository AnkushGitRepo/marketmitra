import { getUserAiConfig } from './userAiConfig';

/**
 * Is there an AI key the user's analysts could use? The server's own answer: a saved, enabled and readable key, or
 * on a self-host the server key. Null when the lookup failed, so a screen can claim nothing either way (#1044).
 */
export async function lookupAiKey(userId: string): Promise<boolean | null> {
  try {
    return (await getUserAiConfig(userId)) !== null;
  } catch {
    return null;
  }
}
