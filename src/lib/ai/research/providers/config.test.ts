import { describe, expect, it } from 'vitest';
import { activeProviders, DEFAULT_PAGE_ORDER, DEFAULT_SEARCH_ORDER, DEFAULT_USER_DAILY_CAP, parseOrder, providerKey, userDailyCap } from './config';
import { isNoProviderHost } from './hosts';

describe('parseOrder', () => {
  it('uses the default when nothing usable is given', () => {
    expect(parseOrder(undefined, DEFAULT_SEARCH_ORDER)).toBe(DEFAULT_SEARCH_ORDER);
    expect(parseOrder('  ', DEFAULT_SEARCH_ORDER)).toBe(DEFAULT_SEARCH_ORDER);
    expect(parseOrder('google,bing', DEFAULT_PAGE_ORDER)).toBe(DEFAULT_PAGE_ORDER);
  });
  it('keeps the given order, drops unknown names and repeats', () => {
    expect(parseOrder('Tavily, tinyfish,nope,tavily', DEFAULT_SEARCH_ORDER)).toEqual(['tavily', 'tinyfish']);
  });
});

describe('providers and keys', () => {
  const env = { TAVILY_API_KEY: ' k ', FIRECRAWL_API_KEY: '', TINYFISH_API_KEY: undefined };
  it('reads a key trimmed, and treats blank as missing', () => {
    expect(providerKey(env, 'tavily')).toBe('k');
    expect(providerKey(env, 'firecrawl')).toBeNull();
    expect(providerKey(env, 'tinyfish')).toBeNull();
  });
  it('keeps only providers that have a key, in order', () => {
    expect(activeProviders(env, DEFAULT_SEARCH_ORDER)).toEqual(['tavily']);
    expect(activeProviders({}, DEFAULT_SEARCH_ORDER)).toEqual([]);
  });
});

describe('userDailyCap', () => {
  it('defaults, accepts 0 to turn it off, and ignores nonsense', () => {
    expect(userDailyCap({})).toBe(DEFAULT_USER_DAILY_CAP);
    expect(userDailyCap({ WEB_PROVIDER_USER_DAILY_CAP: '0' })).toBe(0);
    expect(userDailyCap({ WEB_PROVIDER_USER_DAILY_CAP: '12' })).toBe(12);
    expect(userDailyCap({ WEB_PROVIDER_USER_DAILY_CAP: '-3' })).toBe(DEFAULT_USER_DAILY_CAP);
    expect(userDailyCap({ WEB_PROVIDER_USER_DAILY_CAP: 'lots' })).toBe(DEFAULT_USER_DAILY_CAP);
  });
});

describe('isNoProviderHost', () => {
  it('matches the exchanges and their subdomains only', () => {
    expect(isNoProviderHost('https://www.bseindia.com/x')).toBe(true);
    expect(isNoProviderHost('https://nsearchives.nseindia.in/a.pdf')).toBe(true);
    expect(isNoProviderHost('https://NSEINDIA.com/')).toBe(true);
    expect(isNoProviderHost('https://notbseindia.com/')).toBe(false);
    expect(isNoProviderHost('https://www.moneycontrol.com/')).toBe(false);
    expect(isNoProviderHost('not a url')).toBe(false);
  });
});
