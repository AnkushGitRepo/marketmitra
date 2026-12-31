import { describe, expect, it } from 'vitest';
import { renderState } from '../../scripts/state.mjs';

const full = {
  main: 'abc1234',
  local: 'abc1234',
  production: { version: '0.7.0', commit: 'aaa0000' },
  undeployed: 2,
  prs: [{ number: 5, title: 'fix: x' }],
  decisions: [{ number: 9, title: 'Choose' }],
};

describe('npm run state (#1024)', () => {
  it('says what is on main, what is deployed and what waits on the maintainer', () => {
    const text = renderState(full);
    for (const part of ['abc1234', 'aaa0000 (v0.7.0)', '2 commits on main are not deployed', '#5 fix: x', '#9 Choose']) expect(text).toContain(part);
  });

  it('never reads as up to date when it could not tell', () => {
    expect(renderState({ ...full, undeployed: null })).toContain('whether main is deployed could not be checked');
    expect(renderState({ ...full, fetched: false })).toContain('fetch failed, main may be out of date');
    expect(renderState({ ...full, undeployed: 0 })).not.toContain('could not');
  });

  it('says when something could not be asked, never that there is nothing', () => {
    const text = renderState({ ...full, local: 'def5678', production: null, undeployed: null, prs: null, decisions: null });
    expect(text).toContain('your checkout is at def5678');
    expect(text.match(/could not be checked/g)).toHaveLength(3);
  });
});
