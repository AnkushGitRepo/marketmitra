import { describe, expect, it } from 'vitest';
import { SAVING_LABEL, savingStatus } from './savingStatus';

describe('savingStatus', () => {
  it('is idle when neither the request nor the page refresh is running', () => {
    expect(savingStatus(false, false)).toEqual({ working: false, label: null });
  });

  it('is working while the request is in flight', () => {
    expect(savingStatus(true, false)).toEqual({ working: true, label: SAVING_LABEL });
  });

  it('stays working after the request ends, until the refreshed page data has arrived (#530)', () => {
    expect(savingStatus(false, true)).toEqual({ working: true, label: SAVING_LABEL });
  });

  it('is one continuous working state when both overlap', () => {
    expect(savingStatus(true, true)).toEqual({ working: true, label: SAVING_LABEL });
  });
});
