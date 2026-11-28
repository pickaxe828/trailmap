import { afterEach, describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { amoJwt, setPrivacyPolicy } from './amo-privacy-policy';

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString());

describe('amoJwt', () => {
  test('is an HS256 token AMO accepts: issuer, unique jti, and a short expiry', () => {
    const token = amoJwt('user:1:2', 'shh', 1_800_000_000_000);
    const [header, payload, signature] = token.split('.');
    expect(decode(header!)).toEqual({ alg: 'HS256', typ: 'JWT' });
    const claims = decode(payload!);
    expect(claims).toMatchObject({ iss: 'user:1:2', iat: 1_800_000_000, exp: 1_800_000_060 });
    expect(claims.jti).toBeString();
    expect(decode(amoJwt('user:1:2', 'shh', 1_800_000_000_000).split('.')[1]!).jti).not.toBe(claims.jti);
    expect(signature).toBe(createHmac('sha256', 'shh').update(`${header}.${payload}`).digest('base64url'));
  });
});

describe('setPrivacyPolicy', () => {
  let server: ReturnType<typeof Bun.serve> | undefined;
  afterEach(() => server?.stop(true));

  const mock = (status: number) => {
    const seen: { method: string; path: string; auth: string | null; body: unknown }[] = [];
    server = Bun.serve({
      port: 0,
      async fetch(request) {
        seen.push({
          method: request.method,
          path: new URL(request.url).pathname,
          auth: request.headers.get('authorization'),
          body: await request.json(),
        });
        return Response.json(status < 300 ? {} : { detail: 'nope' }, { status });
      },
    });
    return { seen, apiUrl: `http://localhost:${server.port}/api/v5/` };
  };

  test('PATCHes the add-on’s eula_policy with the policy text, signed with the API secret', async () => {
    const { seen, apiUrl } = mock(200);
    await setPrivacyPolicy({ apiUrl, guid: 'trailmap@pickaxe828', text: 'We keep it local.', issuer: 'user:1:2', secret: 'shh' });
    expect(seen).toHaveLength(1);
    const [call] = seen;
    expect(call!.method).toBe('PATCH');
    expect(call!.path).toBe('/api/v5/addons/addon/trailmap@pickaxe828/eula_policy/');
    expect(call!.body).toEqual({ privacy_policy: { 'en-US': 'We keep it local.' } });
    const token = call!.auth!.replace(/^JWT /, '');
    const [header, payload, signature] = token.split('.');
    expect(signature).toBe(createHmac('sha256', 'shh').update(`${header}.${payload}`).digest('base64url'));
  });

  test('fails with AMO’s status when the policy is refused, without echoing the secret', async () => {
    const { apiUrl } = mock(403);
    const attempt = setPrivacyPolicy({ apiUrl, guid: 'trailmap@pickaxe828', text: 'x', issuer: 'user:1:2', secret: 'shh-secret' });
    await expect(attempt).rejects.toThrow(/403/);
    await attempt.catch((error: Error) => expect(error.message).not.toContain('shh-secret'));
  });
});
