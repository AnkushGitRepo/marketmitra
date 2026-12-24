import { describe, expect, it } from 'vitest';
import { statusAfterEdit } from './editRules';

describe('statusAfterEdit', () => {
  it('keeps a paused alert paused when only its parameters change', () => {
    expect(statusAfterEdit({ current: 'paused', requested: undefined, paramsChanged: true })).toBe('paused');
  });

  it('re-activates a triggered alert whose parameters changed', () => {
    expect(statusAfterEdit({ current: 'triggered', requested: undefined, paramsChanged: true })).toBe('active');
  });

  it('honours an explicit status request', () => {
    expect(statusAfterEdit({ current: 'paused', requested: 'active', paramsChanged: false })).toBe('active');
    expect(statusAfterEdit({ current: 'active', requested: 'paused', paramsChanged: true })).toBe('paused');
  });

  it('leaves the status alone when nothing status-related changed', () => {
    expect(statusAfterEdit({ current: 'triggered', requested: undefined, paramsChanged: false })).toBeNull();
  });
});
