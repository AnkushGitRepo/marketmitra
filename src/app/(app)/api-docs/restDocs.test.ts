import { describe, expect, it } from 'vitest';
import {
  curlSample,
  sendWarningFor,
  shellQuote,
  DOC_HOST,
  exampleUrl,
  jsSample,
  listEndpoints,
  type OpenApiSpec,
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

describe('an operation with no security key is public', () => {
  it('gets no auth in its samples', () => {
    const op = { responses: { '200': { description: 'ok' } } } as unknown as Operation;
    expect(curlSample('/api/stock/TCS/live', 'get', op, 'http://localhost:3000')).not.toMatch(/Bearer|cookie/);
  });
});

describe('code samples for signed-in endpoints show the token form where a token works', () => {
  const host = 'http://localhost:3000';
  const signedIn = { responses: { '200': { description: 'ok' } }, security: [{ cookieAuth: [] }] } as unknown as Operation;

  it('uses a bearer token from an environment variable, never a real token', () => {
    const curl = curlSample('/api/holdings', 'get', signedIn, host);
    expect(curl).toContain(`-H 'Authorization: Bearer $MARKETMITRA_TOKEN'`);
    expect(curl).not.toContain('Clerk session');
    expect(jsSample('/api/holdings', 'get', signedIn, host)).toContain('Authorization: `Bearer ${process.env.MARKETMITRA_TOKEN}`');
    expect(pySample('/api/holdings', 'get', signedIn, host)).toContain(`'Authorization': f'Bearer {os.environ["MARKETMITRA_TOKEN"]}'`);
  });

  it('keeps the session form for routes a token can never reach', () => {
    for (const path of ['/api/settings/tokens', '/api/cron/refresh', '/api/advisor/run', '/api/system/logs']) {
      const curl = curlSample(path, 'get', signedIn, host);
      expect(curl, path).toContain(`--cookie 'your Clerk session'`);
      expect(curl, path).not.toContain('Bearer');
    }
  });

  it('keeps the session form for writes on a route a token can read', () => {
    for (const method of ['post', 'patch', 'delete'] as const) {
      expect(curlSample('/api/holdings', method, signedIn, host)).not.toContain('Bearer');
    }
  });

  it('adds nothing for public endpoints', () => {
    expect(curlSample('/api/search', 'get', searchOp, host)).not.toMatch(/Bearer|cookie/);
  });

  it('escapes single quotes in shellQuote and curlSample bodies', () => {
    expect(shellQuote("O'Reilly")).toBe(`'O'\\''Reilly'`);
    const postOp = {
      requestBody: {
        content: { 'application/json': { example: { note: "can't break out" } } },
      },
    } as Operation;
    expect(curlSample('/api/holdings', 'post', postOp, host)).toContain(`-d '{ "note": "can'\\''t break out" }'`);
  });
});

describe('sendWarningFor (#726)', () => {
  it('warns before DELETE requests', () => {
    expect(sendWarningFor('delete', '/api/holdings/{id}')).toMatchObject({
      title: 'Send real DELETE request?',
      confirmLabel: 'Send DELETE',
    });
  });

  it('warns before AI-spending POST requests', () => {
    expect(sendWarningFor('post', '/api/ai/chat')).toMatchObject({ title: 'Send real AI request?' });
    expect(sendWarningFor('post', '/api/insights/stock')).toMatchObject({ title: 'Send real AI request?' });
    expect(sendWarningFor('post', '/api/research/report')).toMatchObject({ title: 'Send real AI request?' });
    expect(sendWarningFor('post', '/api/mitra/conversations/{id}/messages')).toMatchObject({ title: 'Send real AI request?' });
    expect(sendWarningFor('post', '/api/portfolio-import/extract')).toMatchObject({ title: 'Send real AI request?' });
  });

  it('warns before any cron request, GET included, because it runs the job', () => {
    for (const method of ['get', 'post'] as const) {
      expect(sendWarningFor(method, '/api/cron/send-digest')).toMatchObject({
        title: 'Run a real scheduled job?',
        confirmLabel: 'Run job',
      });
    }
  });

  it('does not warn on safe reads or non-AI writes', () => {
    expect(sendWarningFor('get', '/api/holdings')).toBeNull();
    expect(sendWarningFor('get', '/api/insights/stock')).toBeNull();
    expect(sendWarningFor('post', '/api/holdings')).toBeNull();
  });
});

describe('shared response components', () => {
  it('shows the component a $ref response points at', () => {
    const spec = {
      info: { title: 't', version: '1' },
      paths: { '/api/x': { get: { responses: { '429': { $ref: '#/components/responses/RateLimited' } } } } },
      components: { responses: { RateLimited: { description: 'Rate limited.' } } },
    } as unknown as OpenApiSpec;
    expect(listEndpoints(spec)[0].op.responses).toEqual({ '429': { description: 'Rate limited.' } });
  });
});
