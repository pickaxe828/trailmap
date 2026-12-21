/**
 * Google OAuth Desktop client configuration for Sign in with Google Cloud.
 * Credentials are never committed in the repository: CI injects them into release
 * companion binaries via `bun build --compile --define` once the app is approved,
 * and local builds or forks override them with `TRAILMAP_GOOGLE_OAUTH_CLIENT_ID`
 * and `TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET`.
 */
declare const __TRAILMAP_GOOGLE_OAUTH_CLIENT_ID__: string | undefined;
declare const __TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET__: string | undefined;

const BUILT_IN_CLIENT_ID = typeof __TRAILMAP_GOOGLE_OAUTH_CLIENT_ID__ === 'string'
  ? __TRAILMAP_GOOGLE_OAUTH_CLIENT_ID__.trim() : '';
const BUILT_IN_CLIENT_SECRET = typeof __TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET__ === 'string'
  ? __TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET__.trim() : '';

export interface GoogleOAuthClientConfig {
  clientId: string;
  clientSecret: string;
}

export function resolveGoogleOAuthClient(env: Record<string, string | undefined>): GoogleOAuthClientConfig | null {
  const hasOverride = env.TRAILMAP_GOOGLE_OAUTH_CLIENT_ID !== undefined || env.TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET !== undefined;
  if (hasOverride) {
    const clientId = env.TRAILMAP_GOOGLE_OAUTH_CLIENT_ID?.trim() ?? '';
    const clientSecret = env.TRAILMAP_GOOGLE_OAUTH_CLIENT_SECRET?.trim() ?? '';
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }
  return BUILT_IN_CLIENT_ID && BUILT_IN_CLIENT_SECRET
    ? { clientId: BUILT_IN_CLIENT_ID, clientSecret: BUILT_IN_CLIENT_SECRET }
    : null;
}
