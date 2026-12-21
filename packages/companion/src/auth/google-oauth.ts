import { GoogleProject, GoogleProjectId } from '@trailmap/shared';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { z } from 'zod';
import type { GoogleOAuthClientConfig } from './google-client';

/**
 * Least-privilege scopes verified against Google's live discovery docs (2026-12-21):
 * - `openid email` identifies the account for Settings status display.
 * - `cloud-platform.read-only` covers Cloud Resource Manager v3 `projects:search` without cloud write access.
 * - `aiplatform` covers Vertex AI `generateContent` and `ListPublisherModels` only.
 */
export const GOOGLE_CLOUD_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/cloud-platform.read-only',
  'https://www.googleapis.com/auth/aiplatform',
] as const;

const REQUESTED_SCOPE = GOOGLE_CLOUD_SCOPES.join(' ');
const HTTP_TIMEOUT_MS = 10_000;
const MAX_PROJECT_PAGES = 5;

const GOOGLE_ISSUER = 'https://accounts.google.com';
const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_CRM_BASE = 'https://cloudresourcemanager.googleapis.com';
const ALLOWED_GOOGLE_ORIGINS = new Set([
  'https://accounts.google.com',
  'https://oauth2.googleapis.com',
  'https://www.googleapis.com',
  'https://openidconnect.googleapis.com',
]);

const tokenResponse = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().min(1).optional(),
  token_type: z.string().regex(/^bearer$/i),
  expires_in: z.number().int().positive(),
  scope: z.string().optional(),
});

const projectsPageResponse = z.object({
  projects: z.array(z.looseObject({
    projectId: z.string().optional(),
    displayName: z.string().optional(),
    state: z.string().optional(),
  })).optional(),
  nextPageToken: z.string().optional(),
});

export class GoogleOAuthError extends Error {
  constructor(readonly code: string | undefined, readonly status?: number) {
    super('The Google OAuth request failed');
  }
}

export class GoogleOAuth {
  private readonly overrideOrigin: string | null;
  private readonly issuer: string;
  private readonly authEndpoint: URL;
  private readonly tokenEndpoint: URL;
  private readonly revokeEndpoint: URL;
  private readonly crmBase: string;
  private jwks?: ReturnType<typeof createRemoteJWKSet>;

  constructor(env: Record<string, string | undefined>) {
    const authOverride = env.TRAILMAP_GOOGLE_AUTH_BASE_URL?.trim();
    this.overrideOrigin = authOverride ? new URL(authOverride).origin : null;
    this.issuer = this.overrideOrigin ?? GOOGLE_ISSUER;
    this.authEndpoint = this.overrideOrigin ? new URL('/o/oauth2/v2/auth', this.overrideOrigin) : new URL(GOOGLE_AUTH_ENDPOINT);
    this.tokenEndpoint = this.overrideOrigin ? new URL('/token', this.overrideOrigin) : new URL(GOOGLE_TOKEN_ENDPOINT);
    this.revokeEndpoint = this.overrideOrigin ? new URL('/revoke', this.overrideOrigin) : new URL(GOOGLE_REVOKE_ENDPOINT);
    this.crmBase = (env.TRAILMAP_GOOGLE_CRM_BASE_URL ?? GOOGLE_CRM_BASE).replace(/\/+$/, '');
  }

  authorize(params: {
    clientId: string;
    state: string;
    nonce: string;
    challenge: string;
    redirect: string;
    email?: string | null;
  }): string {
    const url = new URL(this.authEndpoint.href);
    url.search = new URLSearchParams({
      client_id: params.clientId,
      response_type: 'code',
      redirect_uri: params.redirect,
      scope: REQUESTED_SCOPE,
      state: params.state,
      nonce: params.nonce,
      code_challenge: params.challenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: params.email ? 'consent' : 'select_account consent',
    }).toString();
    if (params.email) url.searchParams.set('login_hint', params.email);
    return url.href;
  }

  async exchange(client: GoogleOAuthClientConfig, code: string, verifier: string, redirect: string) {
    return this.tokens({
      grant_type: 'authorization_code',
      client_id: client.clientId,
      client_secret: client.clientSecret,
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
    });
  }

  async refresh(client: GoogleOAuthClientConfig, refreshToken: string) {
    return this.tokens({
      grant_type: 'refresh_token',
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: refreshToken,
    });
  }

  private async tokens(params: Record<string, string>) {
    const response = await this.post(this.tokenEndpoint, params);
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const failure = z.object({ error: z.string() }).safeParse(body);
      throw new GoogleOAuthError(failure.data?.error, response.status);
    }
    return tokenResponse.parse(body);
  }

  async verifyIdentity(idToken: string, clientId: string, now: number, nonce?: string) {
    if (!this.jwks) {
      const url = await this.discover('jwks_uri');
      this.jwks ??= createRemoteJWKSet(url, {
        timeoutDuration: HTTP_TIMEOUT_MS,
        cooldownDuration: 0,
        [customFetch]: (u, options) => fetch(u, { ...options, redirect: 'error' }),
      });
    }
    const { payload } = await jwtVerify(idToken, this.jwks, {
      issuer: this.issuer,
      audience: clientId,
      requiredClaims: ['sub', 'exp', 'iat'],
      currentDate: new Date(now),
      clockTolerance: 5,
    });
    if (
      !payload.sub ||
      (nonce !== undefined && payload.nonce !== nonce) ||
      (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId) ||
      (payload.azp !== undefined && payload.azp !== clientId)
    ) {
      throw new Error('The Google ID token failed validation');
    }
    return {
      subject: payload.sub,
      email: payload.email_verified === true && typeof payload.email === 'string' && payload.email.trim()
        ? payload.email.trim() : null,
    };
  }

  async revoke(token: string): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await this.post(this.revokeEndpoint, { token });
        if (response.status < 500) return response.status === 200;
      } catch {
        // Retry briefly on transient network errors.
      }
      if (attempt < 2) await Bun.sleep(200 * 2 ** attempt);
    }
    return false;
  }

  async listProjects(accessToken: string): Promise<GoogleProject[]> {
    const unique = new Map<string, GoogleProject>();
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PROJECT_PAGES; page += 1) {
      const url = new URL(`${this.crmBase}/v3/projects:search`);
      url.searchParams.set('query', 'state:ACTIVE');
      url.searchParams.set('pageSize', '100');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const response = await fetch(url, {
        headers: { authorization: `Bearer ${accessToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new GoogleOAuthError(undefined, response.status);
      const parsed = projectsPageResponse.parse(body);
      for (const entry of parsed.projects ?? []) {
        if (entry.state && entry.state !== 'ACTIVE') continue;
        const id = GoogleProjectId.safeParse(entry.projectId);
        if (!id.success) continue;
        const displayName = entry.displayName?.trim() || id.data;
        unique.set(id.data, { projectId: id.data, displayName });
      }
      pageToken = parsed.nextPageToken;
      if (!pageToken) break;
    }
    return [...unique.values()];
  }

  private async discover(field: 'jwks_uri'): Promise<URL> {
    const response = await fetch(new URL('/.well-known/openid-configuration', this.issuer), {
      redirect: 'error', signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error('Google discovery failed');
    const metadata = z.object({ issuer: z.string(), [field]: z.string() }).parse(await response.json());
    const endpoint = new URL(metadata[field]);
    const allowedOrigin = this.overrideOrigin ? endpoint.origin === this.overrideOrigin : ALLOWED_GOOGLE_ORIGINS.has(endpoint.origin);
    if (metadata.issuer !== this.issuer || !allowedOrigin || endpoint.username || endpoint.password) {
      throw new Error('Unexpected Google discovery endpoint');
    }
    return endpoint;
  }

  private post(url: URL, fields: Record<string, string>) {
    return fetch(url, {
      method: 'POST',
      body: new URLSearchParams(fields),
      redirect: 'error',
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
  }
}
