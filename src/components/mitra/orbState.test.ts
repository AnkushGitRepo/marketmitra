import { describe, expect, it } from 'vitest';
import { MITRA_ORB_STATES, orbStateForChat, orbStateForInsight, orbStateForStage } from './orbState';

describe('orbStateForStage', () => {
  it('maps every chat activity stage to its own pose', () => {
    expect(orbStateForStage('thinking')).toBe('thinking');
    expect(orbStateForStage('researching')).toBe('searching');
    expect(orbStateForStage('tool')).toBe('working');
    expect(orbStateForStage('writing')).toBe('writing');
  });
});

describe('orbStateForChat', () => {
  it('rests when the reply is not streaming, whatever the stage was', () => {
    expect(orbStateForChat(false, 'writing')).toBe('idle');
    expect(orbStateForChat(false, null)).toBe('idle');
  });
  it('follows the stage while streaming, and thinks when there is none yet', () => {
    expect(orbStateForChat(true, 'researching')).toBe('searching');
    expect(orbStateForChat(true, null)).toBe('thinking');
  });
});

describe('orbStateForInsight', () => {
  it('passes the card phases through', () => {
    expect(orbStateForInsight('idle', false)).toBe('idle');
    expect(orbStateForInsight('thinking', false)).toBe('thinking');
    expect(orbStateForInsight('writing', false)).toBe('writing');
    expect(orbStateForInsight('done', false)).toBe('done');
  });
  it('shows alert when the request failed, over any phase', () => {
    expect(orbStateForInsight('idle', true)).toBe('alert');
    expect(orbStateForInsight('thinking', true)).toBe('alert');
  });
});

describe('MITRA_ORB_STATES', () => {
  it('lists each of the ten states exactly once', () => {
    expect(new Set(MITRA_ORB_STATES).size).toBe(10);
    expect(MITRA_ORB_STATES).toContain('listening');
    expect(MITRA_ORB_STATES).toContain('sleeping');
  });
});
