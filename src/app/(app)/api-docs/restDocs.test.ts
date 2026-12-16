import { describe, expect, it } from 'vitest';
import {
  curlSample,
  DOC_HOST,
  exampleUrl,
  jsSample,
  pySample,
  resolveHost,
  type Operation,
} from './restDocs';

const searchOp: Operation = {
  parameters: [{ name: 'q', in: 'query', required: true, example: 'reliance' }],
  responses: { '200': { description: 'ok' } },
  security: [],
} as unknown as Operation;

describe('resolveHost', () => {
  it('uses the given origin without a trailing slash', () => {
    expect(resolveHost('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(resolveHost('https://marketmitra-v2.vercel.app')).toBe('https://marketmitra-v2.vercel.app');
  });

  it('falls back to the placeholder before the origin is known', () => {
    expect(resolveHost('')).toBe(DOC_HOST);
    expect(resolveHost(undefined)).toBe(DOC_HOST);
  });
});

describe('code samples use the real host', () => {
  const host = 'http://localhost:3000';

  it('builds an absolute example URL on the given host', () => {
    expect(exampleUrl('/api/search', searchOp, host)).toBe('http://localhost:3000/api/search?q=reliance');
  });

  it('emits a relative URL when no host is requested', () => {
    expect(exampleUrl('/api/search', searchOp, null)).toBe('/api/search?q=reliance');
  });

  it('puts the host in the cURL, JS and Python samples', () => {
    expect(curlSample('/api/search', 'get', searchOp, host)).toContain(
      "curl -X GET 'http://localhost:3000/api/search?q=reliance'"
    );
    expect(jsSample('/api/search', 'get', searchOp, host)).toContain(
      "fetch('http://localhost:3000/api/search?q=reliance'"
    );
    expect(pySample('/api/search', 'get', searchOp, host)).toContain("'http://localhost:3000/api/search'");
  });

  it('shows the live host when served from production', () => {
    const live = 'https://marketmitra-v2.vercel.app';
    expect(curlSample('/api/search', 'get', searchOp, live)).toContain(`'${live}/api/search?q=reliance'`);
    expect(curlSample('/api/search', 'get', searchOp, live)).not.toContain('your-deployment');
  });
});
