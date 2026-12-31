import { describe, expect, it } from 'vitest';
import { deskKeyNotice, keyAwareNote, NO_KEY_NOTE, alertChecks } from './keyNote';

describe('keyAwareNote', () => {
  it('says nothing is watching a stock that is waiting and has no key', () => {
    expect(keyAwareNote({ status: 'initializing', hasDossier: false, statusNote: null }, false)).toBe(NO_KEY_NOTE);
    expect(NO_KEY_NOTE).toMatch(/AI key/);
  });
  it('drops an old missing-key note once a key is saved', () => {
    expect(keyAwareNote({ status: 'initializing', hasDossier: false, statusNote: 'Waiting for an AI key. Add one in Settings.' }, true)).toBeNull();
  });
  it('keeps the stored note when the key lookup failed', () => {
    const statusNote = 'Waiting for an AI key. Add one in Settings.';
    expect(keyAwareNote({ status: 'initializing', hasDossier: false, statusNote }, null)).toBe(statusNote);
    expect(keyAwareNote({ status: 'initializing', hasDossier: false, statusNote: null }, null)).toBeNull();
  });
  it('speaks of a working key, since a saved one can be switched off or unreadable', () => {
    expect(NO_KEY_NOTE).toMatch(/no working AI key/i);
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
  it('says nothing when a key works, or when the lookup failed', () => {
    expect(deskKeyNotice([waiting], true, 'hosted')).toBeNull();
    expect(deskKeyNotice([waiting], null, 'hosted')).toBeNull();
  });
  it('says nothing can be watched on an empty desk', () => {
    expect(deskKeyNotice([], false, 'hosted')).toMatch(/no working AI key, so no analyst can watch anything/i);
  });
  it('says nothing is watched when no analyst was ever built, and what still works', () => {
    const notice = deskKeyNotice([waiting, waiting], false, 'hosted');
    expect(notice).toMatch(/nothing on this page is being watched/);
    expect(notice).toMatch(/portfolio, price alerts, the screener and stock pages/);
  });
  it('counts only the stocks without a dossier', () => {
    expect(deskKeyNotice([built, waiting], false, 'hosted')).toMatch(/1 stock here is not being watched/);
    expect(deskKeyNotice([built, waiting, waiting], false, 'hosted')).toMatch(/2 stocks here are not being watched/);
  });
  it('claims nothing about analysts that already have a dossier, which still record plain events', () => {
    expect(deskKeyNotice([built], false, 'hosted')).toBeNull();
  });
});

describe('what is said about price alerts without a key (#1046)', () => {
  it('names them on the hosted site with no condition', () => {
    expect(alertChecks(true, 'off')).toBe('hosted');
    expect(deskKeyNotice([], false, 'hosted')).toMatch(/price alerts, the screener and stock pages\.$/);
  });
  it('says a self-host checks them while the app is running', () => {
    expect(alertChecks(false, undefined)).toBe('while-running');
    expect(deskKeyNotice([], false, 'while-running')).toMatch(/price alerts.*checked while the app is running/);
  });
  it('does not claim them when the self-host has LOCAL_AI_SCHEDULE=off', () => {
    expect(alertChecks(false, 'off')).toBe('off');
    expect(deskKeyNotice([], false, 'off')).not.toMatch(/alert/);
  });
});
