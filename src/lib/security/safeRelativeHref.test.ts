import { describe, expect, it } from 'vitest';
import { safeRelativeHref } from './safeHref';

describe('safeRelativeHref (#715)', () => {
  it('allows single-leading-slash relative app paths', () => {
    expect(safeRelativeHref('/stock/TCS')).toBe('/stock/TCS');
    expect(safeRelativeHref('/portfolio')).toBe('/portfolio');
    expect(safeRelativeHref('/funds/123456')).toBe('/funds/123456');
    expect(safeRelativeHref('  /alerts  ')).toBe('/alerts');
  });

  it('rejects external, protocol-relative, backslash, and script URLs', () => {
    expect(safeRelativeHref('https://evil.example/x')).toBeNull();
    expect(safeRelativeHref('http://evil.example/x')).toBeNull();
    expect(safeRelativeHref('//evil.example/x')).toBeNull();
    expect(safeRelativeHref('/\\evil.example')).toBeNull();
    expect(safeRelativeHref('javascript:alert(1)')).toBeNull();
    expect(safeRelativeHref('')).toBeNull();
    expect(safeRelativeHref(null)).toBeNull();
    expect(safeRelativeHref(undefined)).toBeNull();
  });
});
