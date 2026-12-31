import { describe, expect, it } from 'vitest';
import { deskKeyNotice, keyAwareNote, NO_KEY_NOTE } from './keyNote';

describe('keyAwareNote', () => {
  it('says nothing is watching a stock that is waiting and has no key', () => {
    expect(keyAwareNote({ status: 'initializing', hasDossier: false, statusNote: null }, false)).toBe(NO_KEY_NOTE);
    expect(NO_KEY_NOTE).toMatch(/AI key/);
  });
  it('drops an old missing-key note once a key is saved', () => {
    expect(keyAwareNote({ status: 'initializing', hasDossier: false, statusNote: 'Waiting for an AI key. Add one in Settings.' }, true)).toBeNull();
  });
  it('leaves every other note alone', () => {
    expect(keyAwareNote({ status: 'initializing', hasDossier: false, statusNote: 'Re-queued to retry.' }, true)).toBe('Re-queued to retry.');
    expect(keyAwareNote({ status: 'error', hasDossier: false, statusNote: 'Boom.' }, false)).toBe('Boom.');
    expect(keyAwareNote({ status: 'active', hasDossier: true, statusNote: null }, false)).toBeNull();
    expect(keyAwareNote({ status: 'paused', hasDossier: false, statusNote: null }, false)).toBeNull();
  });
});

describe('deskKeyNotice', () => {
  const built = { hasDossier: true };
  const waiting = { hasDossier: false };

  it('says nothing when a key is saved', () => {
    expect(deskKeyNotice([waiting], true)).toBeNull();
  });
  it('says nothing can be watched on an empty desk', () => {
    expect(deskKeyNotice([], false)).toMatch(/no analyst can watch anything/);
  });
  it('says nothing is watched when no analyst was ever built, and what still works', () => {
    const notice = deskKeyNotice([waiting, waiting], false);
    expect(notice).toMatch(/nothing on this page is being watched/);
    expect(notice).toMatch(/portfolio, price alerts, the screener and stock pages/);
  });
  it('counts only the stocks without a dossier', () => {
    expect(deskKeyNotice([built, waiting], false)).toMatch(/1 stock here is not being watched/);
    expect(deskKeyNotice([built, waiting, waiting], false)).toMatch(/2 stocks here are not being watched/);
  });
  it('claims nothing about analysts that already have a dossier, which still record plain events', () => {
    expect(deskKeyNotice([built], false)).toBeNull();
  });
});
