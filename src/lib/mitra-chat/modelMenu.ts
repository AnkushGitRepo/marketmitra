// The line under "Auto" in the model menu (#753). Pure, so it tests without a browser.

/** A failed load is not an empty list: only an empty list means the user has no key. Null when there is nothing to say. */
export function modelMenuNotice(groupCount: number, loadFailed: boolean): string | null {
  if (groupCount > 0) return null;
  return loadFailed ? 'Could not load your models. Reload the page to try again.' : 'Add an AI key in Settings to unlock provider models.';
}
