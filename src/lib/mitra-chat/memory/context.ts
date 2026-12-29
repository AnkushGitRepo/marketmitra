import { untrusted } from '@/lib/ai/untrusted';
import { memoryContext } from './rules';
import { liveMemoryStore, type MemoryStore } from './store';

/** Sent in place of the list, so an empty block is never read as "nothing saved" after a failed read (#753). */
const UNREADABLE =
  '--- WHAT THE USER HAS TOLD YOU BEFORE ---\nTheir saved memories could not be read just now. Do not say that nothing is saved; if they ask what you remember, say you cannot read it at the moment.';

/** The memory block for the system prompt; '' when there are none. Never throws: a failed read is stated in the block. */
export async function buildMemoryContext(userId: string, store: MemoryStore = liveMemoryStore): Promise<string> {
  try {
    return memoryContext(await store.list(userId), untrusted);
  } catch {
    return UNREADABLE;
  }
}
