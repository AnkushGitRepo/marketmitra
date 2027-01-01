import { describe, expect, it } from 'vitest';
import { APP_KEY_HEADER, dataServiceHeaders } from './dataServiceHeaders';

describe('dataServiceHeaders (#995)', () => {
  it('omits the app key header when APP_RATE_LIMIT_SECRET is unset or blank', () => {
    expect(dataServiceHeaders({ 'content-type': 'application/json' }, {})).toEqual({
      'content-type': 'application/json',
    });
    expect(dataServiceHeaders({}, { APP_RATE_LIMIT_SECRET: '   ' })).toEqual({});
  });

  it('attaches the trimmed app key header alongside existing headers when configured', () => {
    expect(
      dataServiceHeaders(
        { authorization: 'Bearer tok' },
        { APP_RATE_LIMIT_SECRET: '  app-secret  ' }
      )
    ).toEqual({
      authorization: 'Bearer tok',
      [APP_KEY_HEADER]: 'app-secret',
    });
  });
});
