import { experienceContext } from './rules';
import { liveExperienceStore, type ExperienceStore } from './store';

/** The learned-workflow-habits block for the system prompt; '' when disabled, empty, or unreadable. Never throws. */
export async function buildExperienceContext(
  userId: string,
  queryText: string,
  store: ExperienceStore = liveExperienceStore
): Promise<string> {
  try {
    return experienceContext(await store.list(userId), queryText);
  } catch {
    return '';
  }
}
