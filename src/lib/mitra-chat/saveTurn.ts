// Saving a finished turn, and saying so when it did not work (#753). A reply that is shown but not stored would vanish
// on the next load without a word.

import type { UIMessageChunk } from 'ai';

/** JSON so the chat's error banner can show the text (`chatErrorMessage`). */
export const REPLY_NOT_SAVED_ERROR = JSON.stringify({
  error: 'This reply could not be saved and will be gone after a reload. Copy it if you need it, or retry.',
});

/** Adds an error to the end of the stream when `failed()` is true once the source has finished saving. */
export function reportSaveFailure(stream: ReadableStream<UIMessageChunk>, failed: () => boolean): ReadableStream<UIMessageChunk> {
  return stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      flush(controller) {
        if (failed()) controller.enqueue({ type: 'error', errorText: REPLY_NOT_SAVED_ERROR });
      },
    })
  );
}
