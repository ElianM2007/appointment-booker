/**
 * api.js: the only file that talks to Supabase, with plain fetch() (no library).
 *   /rest/v1/...  reads and writes the database
 *   /auth/v1/...  signs the owner in and out
 *
 * The owner's session lives only in this module's memory: refreshing or closing the page signs
 * them out, and nothing is left in localStorage for another person or script to find.
 */
'use strict';

import { SUPABASE_URL, SUPABASE_KEY, isConfigured } from './supabase-config.js';

const TIMEOUT_MS = 15000;
const REFRESH_EARLY_MS = 60000; // renew the session a minute before it expires

let session = null;    // { accessToken, refreshToken, expiresAt } while signed in
let refreshing = null; // the renewal in progress, shared by simultaneous requests

/** `code` is a short machine-readable reason, e.g. '23P01' or 'slot_unavailable'. */
export class ApiError extends Error {
  constructor(code, status = 0) {
    super(`Request failed (${code})`);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

async function send(path, { method = 'GET', body, token, headers = {} } = {}) {
  if (!isConfigured) throw new ApiError('not_configured');
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON: handled as an error below */ }
  if (!response.ok) {
    // Our own database errors arrive as code P0001 with the reason in `message`.
    const code = data?.code === 'P0001' ? data.message : data?.error_code ?? data?.code;
    throw new ApiError(String(code ?? 'http_error'), response.status);
  }
  return data;
}

function startSession(data) {
  if (typeof data?.access_token !== 'string' || typeof data.refresh_token !== 'string') throw new ApiError('bad_session');
  session = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000,
  };
}

async function renewSession() {
  const current = session;
  try {
    const data = await send('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: current.refreshToken } });
    if (session === current) startSession(data); // unless they signed out meanwhile
  } catch (error) {
    // The server refused the session: it is over. A network problem is not a refusal.
    if (error.status >= 400 && error.status < 500 && error.status !== 429 && session === current) session = null;
    throw error;
  }
}

/** A request as a visitor (no session). */
export const publicRequest = (path, options) => send(path, options);

/** A request as the signed-in owner, renewing the session first when it is about to expire. */
export async function staffRequest(path, options = {}) {
  if (session && Date.now() > session.expiresAt - REFRESH_EARLY_MS) {
    refreshing ??= renewSession().finally(() => { refreshing = null; });
    await refreshing;
  }
  if (!session) throw new ApiError('signed_out', 401);
  return send(path, { ...options, token: session.accessToken });
}

export const isSignedIn = () => session !== null;

/** Sign in, then check the account really is staff (a stranger could create an account). */
export async function signIn(email, password) {
  startSession(await send('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } }));
  let staff = false;
  try {
    staff = await staffRequest('/rest/v1/rpc/is_staff', { method: 'POST', body: {} });
  } finally {
    if (staff !== true) await signOut();
  }
  if (staff !== true) throw new ApiError('not_staff', 403);
}

/** Forget the session at once, then tell the server to cancel it (best effort). */
export async function signOut() {
  const token = session?.accessToken;
  session = null;
  if (!token) return;
  try {
    await send('/auth/v1/logout?scope=local', { method: 'POST', token });
  } catch { /* offline: the page has already forgotten it, and it expires on its own */ }
}
