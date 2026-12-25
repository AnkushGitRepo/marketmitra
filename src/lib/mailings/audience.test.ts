import { describe, expect, it } from 'vitest';
import { withoutPausedUsers } from './audience';

describe('withoutPausedUsers', () => {
  it('drops deactivated and pending-deletion users from a mailing audience', () => {
    expect(withoutPausedUsers(['a', 'b', 'c'], ['b'])).toEqual(['a', 'c']);
  });

  it('keeps everyone when nobody is paused, and does not change its input', () => {
    const ids = ['a', 'b'];
    expect(withoutPausedUsers(ids, [])).toEqual(['a', 'b']);
    expect(ids).toEqual(['a', 'b']);
  });
});
