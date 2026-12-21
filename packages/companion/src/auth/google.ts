import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { GoogleProjectId, type ErrorCode, type GoogleCloudStatus, type GoogleProject } from '@trailmap/shared';
import { z } from 'zod';
import type { CompanionContext } from '../handle';
import { resolveGoogleOAuthClient, type GoogleOAuthClientConfig } from './google-client';
import { GoogleOAuth, GoogleOAuthError } from './google-oauth';

const ACCOUNT_KEY = 'google.account';
const CALLBACK_PATH = '/auth/callback';
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const REFRESH_MARGIN_MS = 60_000;

const sessionSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string().optional(),
  idToken: z.string().optional(),
  scopes: z.array(z.string()),
  expiresAt: z.number(),
});

const accountSchema = z.object({
  subject: z.string(),
  email: z.string().nullable(),
  projectId: GoogleProjectId.nullable(),
  session: sessionSchema.optional(),
});
type Account = z.infer<typeof accountSchema>;

type Attempt = {
  server: ReturnType<typeof Bun.serve>;
  timer: ReturnType<typeof setTimeout>;
  claimed: boolean;
};

export class GoogleAuthError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly status?: number) {
    super(message);
  }
}

const authByContext = new WeakMap<CompanionContext, GoogleCloudAuth>();

export function getGoogleCloudAuth(ctx: CompanionContext): GoogleCloudAuth {
  let auth = authByContext.get(ctx);
  if (!auth) {
    auth = new GoogleCloudAuth(ctx);
    authByContext.set(ctx, auth);
  }
  return auth;
}

export function disposeGoogleCloudAuth(ctx: CompanionContext) {
  authByContext.get(ctx)?.close();
  authByContext.delete(ctx);
}

export class GoogleCloudAuth {
  private readonly oauth: GoogleOAuth;
  private readonly now: () => number;
  private attempt?: Attempt;
  private queue: Promise<unknown> = Promise.resolve();
  private tokenFlight?: Promise<{ token: string; projectId: string | null }>;
  private signOutFlight?: Promise<boolean>;
  private closed = false;

  constructor(private readonly ctx: CompanionContext) {
    this.oauth = new GoogleOAuth(ctx.env);
    this.now = ctx.now ?? Date.now;
  }

  isConfigured(): boolean {
    return resolveGoogleOAuthClient(this.ctx.env) !== null;
  }

  private requireClient(): GoogleOAuthClientConfig {
    const client = resolveGoogleOAuthClient(this.ctx.env);
    if (!client) {
      throw new GoogleAuthError('auth_unavailable', 'Sign in with Google Cloud is not set up in this build. Use an API key instead.');
    }
    return client;
  }

  async status(): Promise<GoogleCloudStatus> {
    const account = await this.safeReadAccount();
    const sessionExpired = Boolean(account && !account.session);
    return {
      configured: this.isConfigured(),
      signedIn: Boolean(account?.session),
      ...(sessionExpired ? { sessionExpired: true } : {}),
      email: account?.session ? account.email : null,
      projectId: account?.session ? account.projectId : null,
      signingIn: this.attempt !== undefined,
    };
  }

  /**
   * True while the user is signed in OR had an active sign-in whose session expired/revoked
   * without explicit sign-out. Prevents automatic fallback to a saved API key on auth failure.
   */
  async usesGoogleAccount(): Promise<boolean> {
    if (this.signOutFlight) return false;
    const account = await this.safeReadAccount();
    return account !== null;
  }

  signIn(): Promise<string> {
    return this.exclusive(async () => {
      const client = this.requireClient();
      if (this.attempt) throw new GoogleAuthError('auth_in_progress', 'Google Cloud sign-in is already in progress.');
      const account = await this.safeReadAccount();
      if (account?.session) {
        throw new GoogleAuthError('auth_unavailable', 'You are already signed in with Google Cloud.');
      }
      const state = randomBytes(32).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      let attempt: Attempt;
      const fetch = async (request: Request): Promise<Response> => {
        const url = new URL(request.url);
        if (url.origin !== redirect.origin || url.pathname !== CALLBACK_PATH || request.method !== 'GET') {
          return callbackPage('Not found.', 404);
        }
        const received = Buffer.from(url.searchParams.get('state') ?? '');
        const expected = Buffer.from(state);
        if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
          return callbackPage('This callback does not match the sign-in attempt.', 400);
        }
        if (attempt.claimed || this.attempt !== attempt) return callbackPage('This callback has already been used.', 409);

        attempt.claimed = true;
        clearTimeout(attempt.timer);
        try {
          await this.exclusive(async () => {
            if (this.attempt !== attempt || this.signOutFlight) throw new Error('Sign-in ended');
            const current = await this.safeReadAccount();
            if (JSON.stringify(current) !== JSON.stringify(account)) throw new Error('Account changed during sign-in');
            await this.complete(url, client, verifier, redirect.href, nonce, current);
          });
          this.endAttempt(attempt);
          this.ctx.emit?.({ type: 'event', name: 'google.completed' });
          return callbackPage('Signed in to Google Cloud. You can close this tab.');
        } catch (error) {
          this.endAttempt(attempt);
          const message = error instanceof GoogleAuthError ? error.message : 'Google Cloud sign-in failed. Try again in Trailmap.';
          if (!this.closed) this.ctx.emit?.({ type: 'event', name: 'google.failed', message });
          return callbackPage(message, 400);
        }
      };
      if (this.closed) throw new GoogleAuthError('auth_unavailable', 'The companion connection closed.');
      const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 30, fetch });
      const redirect = new URL(CALLBACK_PATH, server.url);
      const timer = setTimeout(() => {
        this.endAttempt(attempt);
        this.ctx.emit?.({ type: 'event', name: 'google.failed', message: 'Google Cloud sign-in timed out. Try again in Trailmap.' });
      }, SIGN_IN_TIMEOUT_MS);
      attempt = { server, timer, claimed: false };
      this.attempt = attempt;
      this.ctx.emit?.({ type: 'event', name: 'google.changed' });
      return this.oauth.authorize({
        clientId: client.clientId, state, nonce, challenge, redirect: redirect.href, email: account?.email,
      });
    });
  }

  async listProjects(): Promise<GoogleProject[]> {
    const { token } = await this.getCredentials();
    try {
      return await this.oauth.listProjects(token);
    } catch (error) {
      const status = error instanceof GoogleOAuthError ? error.status : undefined;
      if (status === 401) {
        await this.clearSessionOnInvalidGrant();
        throw new GoogleAuthError('auth_required', 'Your Google Cloud session ended. Sign in again.', status);
      }
      throw new GoogleAuthError('auth_unavailable', 'Could not list your Google Cloud projects. Enter a project ID instead.', status);
    }
  }

  setProject(projectId: GoogleProjectId): Promise<GoogleProjectId> {
    return this.exclusive(async () => {
      const account = await this.safeReadAccount();
      if (!account?.session) throw new GoogleAuthError('auth_required', 'Sign in with Google Cloud before choosing a project.');
      await this.writeAccount({ ...account, projectId });
      this.ctx.emit?.({ type: 'event', name: 'google.changed' });
      return projectId;
    });
  }

  signOut(): Promise<boolean> {
    this.signOutFlight ??= this.exclusive(async () => {
      if (this.attempt) this.endAttempt(this.attempt);
      const account = await this.safeReadAccount();
      const tokenToRevoke = account?.session?.refreshToken ?? account?.session?.accessToken;
      const confirmed = !tokenToRevoke || await this.oauth.revoke(tokenToRevoke);
      if (account) await this.ctx.secrets.delete(ACCOUNT_KEY);
      this.ctx.emit?.({ type: 'event', name: 'google.changed' });
      return confirmed;
    }).finally(() => {
      this.signOutFlight = undefined;
    });
    return this.signOutFlight;
  }

  /** For companion inference and project listing only. Refreshes expired tokens atomically under the account lock. */
  getCredentials(): Promise<{ token: string; projectId: string | null }> {
    if (this.signOutFlight) return Promise.reject(new GoogleAuthError('auth_required', 'Google Cloud sign-out is in progress.'));
    this.tokenFlight ??= this.exclusive(() => this.freshCredentials())
      .then((creds) => {
        if (this.signOutFlight) throw new GoogleAuthError('auth_required', 'Google Cloud sign-out is in progress.');
        return creds;
      })
      .finally(() => {
        this.tokenFlight = undefined;
      });
    return this.tokenFlight;
  }

  /** Called after an upstream HTTP 401 on an OAuth access token: forces one refresh (or clears session if refresh fails). */
  forceRefreshCredentials(rejectedToken: string): Promise<{ token: string; projectId: string | null }> {
    if (this.signOutFlight) return Promise.reject(new GoogleAuthError('auth_required', 'Google Cloud sign-out is in progress.'));
    this.tokenFlight ??= this.exclusive(() => this.freshCredentials(rejectedToken))
      .then((creds) => {
        if (this.signOutFlight) throw new GoogleAuthError('auth_required', 'Google Cloud sign-out is in progress.');
        return creds;
      })
      .finally(() => {
        this.tokenFlight = undefined;
      });
    return this.tokenFlight;
  }

  /** Invalidates the active session after a second 401 while keeping the account record so a saved API key is not billed silently. */
  invalidateSession(): Promise<void> {
    return this.clearSessionOnInvalidGrant();
  }

  close(): void {
    this.closed = true;
    if (this.attempt) this.endAttempt(this.attempt);
  }

  private async freshCredentials(rejectedToken?: string): Promise<{ token: string; projectId: string | null }> {
    const account = await this.safeReadAccount();
    const session = account?.session;
    if (!session) throw new GoogleAuthError('auth_required', 'Sign in with Google Cloud to continue.');
    const rejected = rejectedToken !== undefined && session.accessToken === rejectedToken;
    if (!rejected && session.expiresAt - this.now() > REFRESH_MARGIN_MS) {
      return { token: session.accessToken, projectId: account.projectId };
    }
    if (!rejected && !session.refreshToken && session.expiresAt > this.now()) {
      return { token: session.accessToken, projectId: account.projectId };
    }
    if (!session.refreshToken) return this.requireSignIn(account);
    const client = resolveGoogleOAuthClient(this.ctx.env);
    if (!client) {
      throw new GoogleAuthError('auth_unavailable', 'Sign in with Google Cloud is not set up in this build.');
    }
    let tokens: Awaited<ReturnType<GoogleOAuth['refresh']>>;
    try {
      tokens = await this.oauth.refresh(client, session.refreshToken);
    } catch (error) {
      if (error instanceof GoogleOAuthError && error.code && ['invalid_grant', 'invalid_token', 'unauthorized_client'].includes(error.code)) {
        return this.requireSignIn(account, error.status);
      }
      throw new GoogleAuthError('auth_unavailable', 'Could not refresh the Google Cloud session.', error instanceof GoogleOAuthError ? error.status : undefined);
    }
    const scopes = tokens.scope?.split(/\s+/).filter(Boolean) ?? session.scopes;
    // Google usually omits refresh_token on refresh; preserve the existing one unless replaced.
    const next = {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? session.refreshToken,
      idToken: session.idToken,
      scopes,
      expiresAt: this.now() + tokens.expires_in * 1000,
    };
    if (tokens.id_token) {
      try {
        const identity = await this.oauth.verifyIdentity(tokens.id_token, client.clientId, this.now());
        if (identity.subject === account.subject) next.idToken = tokens.id_token;
      } catch {
        // Keep previously verified identity if refresh ID token fails validation.
      }
    }
    await this.writeAccount({ ...account, session: next });
    return { token: next.accessToken, projectId: account.projectId };
  }

  private async clearSessionOnInvalidGrant(): Promise<void> {
    await this.exclusive(async () => {
      const account = await this.safeReadAccount();
      if (!account?.session) return;
      await this.writeAccount({ ...account, session: undefined });
      this.ctx.emit?.({ type: 'event', name: 'google.changed' });
    });
  }

  private async requireSignIn(account: Account, status?: number): Promise<never> {
    await this.writeAccount({ ...account, session: undefined });
    this.ctx.emit?.({ type: 'event', name: 'google.changed' });
    throw new GoogleAuthError('auth_required', 'Your Google Cloud session ended. Sign in again.', status);
  }

  private async complete(
    callback: URL, client: GoogleOAuthClientConfig, verifier: string, redirect: string, nonce: string, account: Account | null,
  ): Promise<void> {
    if (callback.searchParams.has('error')) {
      throw new GoogleAuthError('auth_unavailable', 'Google did not authorize this sign-in.');
    }
    const code = callback.searchParams.get('code');
    if (!code) throw new Error('Invalid authorization callback');
    const tokens = await this.oauth.exchange(client, code, verifier, redirect);
    if (!tokens.id_token) throw new Error('Incomplete authorization grant');
    const identity = await this.oauth.verifyIdentity(tokens.id_token, client.clientId, this.now(), nonce);
    if (this.closed) throw new Error('Sign-in ended');
    const preservedProject = account && account.subject === identity.subject ? account.projectId : null;
    await this.writeAccount({
      subject: identity.subject,
      email: identity.email,
      projectId: preservedProject,
      session: {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        idToken: tokens.id_token,
        scopes: tokens.scope?.split(/\s+/).filter(Boolean) ?? [],
        expiresAt: this.now() + tokens.expires_in * 1000,
      },
    });
  }

  private endAttempt(attempt: Attempt) {
    clearTimeout(attempt.timer);
    if (this.attempt === attempt) this.attempt = undefined;
    void attempt.server.stop();
  }

  private async safeReadAccount(): Promise<Account | null> {
    return this.readAccount().catch(() => this.exclusive(async () => {
      try {
        return await this.readAccount();
      } catch {
        try {
          await this.ctx.secrets.delete(ACCOUNT_KEY);
          this.ctx.log('Removed unreadable Google Cloud account');
        } catch {
          this.ctx.log('Could not remove unreadable Google Cloud account');
        }
        return null;
      }
    }));
  }

  private async readAccount(): Promise<Account | null> {
    const record = await this.ctx.secrets.get(ACCOUNT_KEY);
    return record === null ? null : accountSchema.parse(JSON.parse(record));
  }

  private writeAccount(account: Account): Promise<void> {
    return this.ctx.secrets.set(ACCOUNT_KEY, JSON.stringify(account));
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(() => this.ctx.secrets.lockGoogleAccount(work));
    this.queue = result.catch(() => {});
    return result;
  }
}

function callbackPage(message: string, status = 200): Response {
  return new Response(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
