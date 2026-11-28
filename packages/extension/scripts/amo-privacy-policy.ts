/**
 * Sets the add-on's privacy policy on addons.mozilla.org from `docs/PRIVACY.md`, so the store listing always shows the
 * policy that shipped with the code. web-ext's `sign` cannot set it; AMO's eula_policy endpoint can.
 *
 * Run by the Release workflow: `bun scripts/amo-privacy-policy.ts <policy file>` with MOZILLA_API_JWT_ISSUER and
 * MOZILLA_API_JWT_SECRET set (https://addons.mozilla.org/developers/addon/api/key/).
 */
import { createHmac, randomUUID } from 'node:crypto';
import { GECKO_EXTENSION_ID } from '@trailmap/shared';

const AMO_API_URL = 'https://addons.mozilla.org/api/v5/';
/** AMO rejects tokens that live longer than five minutes; one request needs far less. */
const TOKEN_LIFETIME_S = 60;

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** An AMO API token: https://mozilla.github.io/addons-server/topics/api/auth.html */
export function amoJwt(issuer: string, secret: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const unsigned = `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url({ iss: issuer, jti: randomUUID(), iat, exp: iat + TOKEN_LIFETIME_S })}`;
  return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
}

export async function setPrivacyPolicy(options: {
  apiUrl?: string;
  guid: string;
  text: string;
  issuer: string;
  secret: string;
}): Promise<void> {
  const url = new URL(`addons/addon/${options.guid}/eula_policy/`, options.apiUrl ?? AMO_API_URL);
  const response = await fetch(url, {
    method: 'PATCH',
    headers: { Authorization: `JWT ${amoJwt(options.issuer, options.secret)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ privacy_policy: { 'en-US': options.text } }),
  });
  if (!response.ok) throw new Error(`AMO refused the privacy policy (${response.status}): ${await response.text()}`);
}

if (import.meta.main) {
  const [policyFile] = process.argv.slice(2);
  const issuer = process.env.MOZILLA_API_JWT_ISSUER;
  const secret = process.env.MOZILLA_API_JWT_SECRET;
  if (!policyFile || !issuer || !secret) {
    console.error('Usage: MOZILLA_API_JWT_ISSUER=… MOZILLA_API_JWT_SECRET=… bun scripts/amo-privacy-policy.ts <policy file>');
    process.exit(1);
  }
  await setPrivacyPolicy({ guid: GECKO_EXTENSION_ID, text: (await Bun.file(policyFile).text()).trim(), issuer, secret });
  console.log(`Privacy policy set for ${GECKO_EXTENSION_ID}`);
}
