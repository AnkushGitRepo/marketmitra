import { isHosted } from '@/lib/deployment-mode';
import { getDb } from '@/lib/mongodb';
import { logEvent } from '@/lib/system/eventLog';
import { eraseUserData } from './erasure';
import { accountMailer } from './mailer';
import { mongoLifecycleStore } from './lifecycleStore';
import { recordErasureReceipt } from './receiptStore';
import type { AccountDeps } from './service';

const SOURCE = 'account';

/** Removes the Clerk user. Already gone (404) counts as done, so a retry after a partial failure finishes cleanly. */
async function deleteClerkUser(userId: string): Promise<void> {
  const { clerkClient } = await import('@clerk/nextjs/server');
  try {
    await (await clerkClient()).users.deleteUser(userId);
  } catch (error) {
    const status = (error as { status?: number } | null)?.status;
    if (status === 404) return;
    throw error;
  }
}

/** The real dependencies for the account service: MongoDB, Clerk, the event log and the clock. */
export function realAccountDeps(): AccountDeps {
  return {
    hosted: isHosted(),
    store: mongoLifecycleStore,
    now: () => new Date(),
    erase: async (userId) => eraseUserData(await getDb(), userId),
    deleteSignIn: deleteClerkUser,
    recordReceipt: async (receipt) => {
      try {
        await recordErasureReceipt(receipt);
      } catch {
        // Best effort: never turn a completed deletion into an error.
      }
    },
    mail: accountMailer,
    log: async ({ level, message }) => {
      try {
        await logEvent({ level, source: SOURCE, message });
      } catch {
        // The event log is best effort; a down log must not turn a finished deletion into an error.
      }
    },
  };
}
