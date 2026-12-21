import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { GOOGLE_CLOUD_SCOPES } from './google-oauth';

export const MOCK_GOOGLE_EMAIL = 'cloud-user@example.test';
export const MOCK_GOOGLE_CLIENT_ID = 'mock-google-client-id.apps.googleusercontent.com';
export const MOCK_GOOGLE_CLIENT_SECRET = 'mock-google-client-secret';
export const MOCK_GOOGLE_SCOPE = GOOGLE_CLOUD_SCOPES.join(' ');

export function startMockGoogleOAuth(
  otherRoutes = (_request: Request): Response | Promise<Response> => new Response(null, { status: 404 }),
) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'mock-google-key', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, URL>();
  const authorizations: URL[] = [];
  const exchanges: URLSearchParams[] = [];
  const revocations: URLSearchParams[] = [];
  const behavior = {
    scope: MOCK_GOOGLE_SCOPE,
    accessToken: 'google-access-0',
    refreshToken: 'google-refresh-0',
    expiresIn: 3600,
    claims: {} as Record<string, unknown>,
    refreshError: null as string | null,
    rotateRefresh: false,
    revokeStatus: 200,
    projects: [
      { projectId: 'trailmap-prod-1', displayName: 'Trailmap Prod', state: 'ACTIVE' },
      { projectId: 'trailmap-dev-2', displayName: 'Trailmap Dev', state: 'ACTIVE' },
      { projectId: 'deleted-proj-3', displayName: 'Deleted', state: 'DELETE_REQUESTED' },
    ] as Array<{ projectId: string; displayName?: string; state?: string }>,
    projectsStatus: 200,
  };
  let refreshCount = 0;

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request): Promise<Response> {
      const url = new URL(request.url);
      const issuer = url.origin;
      switch (url.pathname) {
        case '/o/oauth2/v2/auth': {
          authorizations.push(url);
          const redirect = new URL(url.searchParams.get('redirect_uri')!);
          const code = crypto.randomUUID();
          codes.set(code, url);
          redirect.searchParams.set('code', code);
          redirect.searchParams.set('state', url.searchParams.get('state')!);
          return Response.redirect(redirect);
        }
        case '/.well-known/openid-configuration':
          return Response.json({
            issuer,
            authorization_endpoint: `${issuer}/o/oauth2/v2/auth`,
            token_endpoint: `${issuer}/token`,
            revocation_endpoint: `${issuer}/revoke`,
            jwks_uri: `${issuer}/certs`,
          });
        case '/certs':
          return Response.json({ keys: [jwk] });
        case '/revoke':
          revocations.push(new URLSearchParams(await request.text()));
          return new Response(behavior.revokeStatus === 200 ? '{}' : '{"error":"invalid_token"}', {
            status: behavior.revokeStatus,
            headers: { 'content-type': 'application/json' },
          });
        case '/token': {
          const form = new URLSearchParams(await request.text());
          exchanges.push(form);
          if (form.get('grant_type') === 'refresh_token') {
            if (behavior.refreshError) return Response.json({ error: behavior.refreshError }, { status: 400 });
            refreshCount += 1;
            return Response.json({
              access_token: `google-access-${refreshCount}`,
              ...(behavior.rotateRefresh ? { refresh_token: `google-refresh-${refreshCount}` } : {}),
              token_type: 'Bearer',
              scope: behavior.scope,
              expires_in: behavior.expiresIn,
            });
          }
          const code = form.get('code') ?? '';
          const pending = codes.get(code);
          if (!pending || !codes.delete(code)) return Response.json({ error: 'invalid_grant' }, { status: 400 });
          const verifier = form.get('code_verifier') ?? '';
          const expectedChallenge = createHash('sha256').update(verifier).digest('base64url');
          if (expectedChallenge !== pending.searchParams.get('code_challenge')) {
            return Response.json({ error: 'invalid_grant' }, { status: 400 });
          }
          const clientId = form.get('client_id') ?? '';
          const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
          const header = encode({ alg: 'RS256', kid: jwk.kid });
          const claims = encode({
            iss: issuer,
            aud: clientId,
            azp: clientId,
            sub: 'mock-google-sub-1',
            nonce: pending.searchParams.get('nonce'),
            email: MOCK_GOOGLE_EMAIL,
            email_verified: true,
            exp: 2_000_000_000,
            iat: 1_700_000_000,
            ...behavior.claims,
          });
          const signed = `${header}.${claims}`;
          return Response.json({
            access_token: behavior.accessToken,
            refresh_token: behavior.refreshToken,
            id_token: `${signed}.${sign('RSA-SHA256', Buffer.from(signed), privateKey).toString('base64url')}`,
            token_type: 'Bearer',
            scope: behavior.scope,
            expires_in: behavior.expiresIn,
          });
        }
        case '/v3/projects:search': {
          if (!request.headers.get('authorization')?.startsWith('Bearer ')) {
            return Response.json({ error: { code: 401, status: 'UNAUTHENTICATED', message: 'Missing token' } }, { status: 401 });
          }
          if (behavior.projectsStatus !== 200) {
            return Response.json({ error: { code: behavior.projectsStatus, message: 'Listing failed' } }, { status: behavior.projectsStatus });
          }
          return Response.json({ projects: behavior.projects });
        }
        default:
          return otherRoutes(request);
      }
    },
  });

  return { server, origin: server.url.origin, behavior, authorizations, exchanges, revocations };
}
