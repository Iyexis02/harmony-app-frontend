// @vitest-environment node
/**
 * Spotify 2026 — connect flow (PKCE + state)
 *
 * Run: npx vitest run __tests__/spotify-2026-connect-flow.test.ts
 *
 * Covers:
 *  1. /api/spotify/connect mints state + PKCE cookies and asks Spotify for the single
 *     `user-top-read` scope with an S256 challenge derived from the stored verifier.
 *  2. The callback happy path: matching state -> token exchange with code_verifier ->
 *     /v1/me -> connectSpotify(account_id included) -> success redirect.
 *  3. A forged/missing state is rejected with ?error=invalid_state before any token
 *     exchange happens, and the one-shot cookies are cleared either way.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';

// ---------------------------------------------------------------------------
// Mocks — declared before the modules under test are imported
// ---------------------------------------------------------------------------

const mockGetServerSession = vi.fn();
vi.mock('next-auth', () => ({ getServerSession: mockGetServerSession }));

// Importing the real NextAuth route would boot the provider chain; the callback only
// needs `authOptions` to exist.
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));

const mockConnectSpotify = vi.fn();
vi.mock('@/app/serverActions/auth', () => ({ connectSpotify: mockConnectSpotify }));

/**
 * In-memory stand-in for the Next cookie store.
 *
 * It models the cookie **path**, because that is where a real bug hides: cookies written
 * with `path: '/api/spotify/connect'` are not removed by a delete that targets the
 * default path `/`, so a name-only delete leaves the state/verifier pair alive until
 * their maxAge expires. A path-blind mock passes either way and proves nothing.
 */
const cookieJar = new Map<string, { value: string; path: string }>();
type CookieOptions = { path?: string };
const mockCookies = {
  get: (name: string) => {
    const entry = cookieJar.get(name);
    return entry ? { name, value: entry.value } : undefined;
  },
  set: (name: string, value: string, options?: CookieOptions) => {
    cookieJar.set(name, { value, path: options?.path ?? '/' });
  },
  delete: (target: string | ({ name: string } & CookieOptions)) => {
    const name = typeof target === 'string' ? target : target.name;
    const path = typeof target === 'string' ? '/' : (target.path ?? '/');
    const entry = cookieJar.get(name);
    if (entry && entry.path === path) cookieJar.delete(name);
  },
};
vi.mock('next/headers', () => ({ cookies: async () => mockCookies }));

const { GET: connectRoute, STATE_COOKIE, VERIFIER_COOKIE, CONNECT_COOKIE_PATH } = await import(
  '@/app/api/spotify/connect/route'
);
const { GET: callbackRoute } = await import('@/app/api/spotify/connect/callback/route');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SETTINGS = 'http://127.0.0.1:3000/profile/settings';

function locationOf(response: Response): string {
  return response.headers.get('location') ?? '';
}

function callbackRequest(params: Record<string, string>) {
  const query = new URLSearchParams(params).toString();
  return new Request(`http://127.0.0.1:3000/api/spotify/connect/callback?${query}`) as never;
}

function spotifyResponses() {
  return vi.fn(async (url: string | URL, _init?: RequestInit) => {
    const href = url.toString();
    if (href.includes('accounts.spotify.com/api/token')) {
      return {
        ok: true,
        json: async () => ({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 }),
      } as unknown as Response;
    }
    if (href.includes('api.spotify.com/v1/me')) {
      return {
        ok: true,
        json: async () => ({ id: 'spotify-user-id', account_id: 'spotify-account-id' }),
      } as unknown as Response;
    }
    throw new Error(`Unexpected fetch: ${href}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  cookieJar.clear();
  process.env.NEXTAUTH_URL = 'http://127.0.0.1:3000';
  process.env.SPOTIFY_CLIENT_ID = 'client-id';
  process.env.SPOTIFY_CLIENT_SECRET = 'client-secret';
  mockGetServerSession.mockResolvedValue({ authProvider: 'EMAIL', accessToken: 'jwt' });
  mockConnectSpotify.mockResolvedValue({ ok: true, data: {} });
});

// ---------------------------------------------------------------------------
// 1. Authorization request
// ---------------------------------------------------------------------------

describe('GET /api/spotify/connect', () => {
  it('redirects to Spotify with state, an S256 challenge and only user-top-read', async () => {
    const response = await connectRoute();
    const authorizeUrl = new URL(locationOf(response));

    expect(authorizeUrl.origin + authorizeUrl.pathname).toBe('https://accounts.spotify.com/authorize');
    expect(authorizeUrl.searchParams.get('scope')).toBe('user-top-read');
    expect(authorizeUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorizeUrl.searchParams.get('redirect_uri')).toBe(
      'http://127.0.0.1:3000/api/spotify/connect/callback'
    );

    // The state in the URL is the one stored in the httpOnly cookie…
    expect(authorizeUrl.searchParams.get('state')).toBe(cookieJar.get(STATE_COOKIE)?.value);
    expect(cookieJar.get(STATE_COOKIE)?.path).toBe(CONNECT_COOKIE_PATH);

    // …and the challenge really is SHA-256(verifier), i.e. PKCE is wired, not decorative.
    const verifier = cookieJar.get(VERIFIER_COOKIE)!.value;
    const expectedChallenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    expect(authorizeUrl.searchParams.get('code_challenge')).toBe(expectedChallenge);
  });

  it('refuses to start a connect for a legacy Spotify-authenticated session', async () => {
    mockGetServerSession.mockResolvedValue({ authProvider: 'SPOTIFY' });

    const response = await connectRoute();

    // A full-page navigation must land somewhere readable, not on a raw JSON body.
    expect(locationOf(response)).toBe(`${SETTINGS}?error=already_spotify`);
    expect(cookieJar.size).toBe(0);
  });

  it('sends an unauthenticated visitor to the login page', async () => {
    mockGetServerSession.mockResolvedValue(null);

    const response = await connectRoute();

    expect(locationOf(response)).toContain('/login?callbackUrl=');
    expect(cookieJar.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Callback — happy path
// ---------------------------------------------------------------------------

describe('GET /api/spotify/connect/callback', () => {
  it('exchanges the code with the PKCE verifier and links the account', async () => {
    const fetchMock = spotifyResponses();
    vi.stubGlobal('fetch', fetchMock);

    mockCookies.set(STATE_COOKIE, 'state-123', { path: CONNECT_COOKIE_PATH });
    mockCookies.set(VERIFIER_COOKIE, 'verifier-abc', { path: CONNECT_COOKIE_PATH });

    const response = await callbackRoute(callbackRequest({ code: 'auth-code', state: 'state-123' }));

    expect(locationOf(response)).toBe(`${SETTINGS}?success=spotify_connected`);

    const tokenBody = fetchMock.mock.calls[0][1];
    const sentParams = new URLSearchParams(tokenBody?.body as string);
    expect(sentParams.get('code_verifier')).toBe('verifier-abc');
    expect(sentParams.get('code')).toBe('auth-code');

    expect(mockConnectSpotify).toHaveBeenCalledWith(
      expect.objectContaining({
        spotifyId: 'spotify-user-id',
        spotifyAccountId: 'spotify-account-id',
        spotifyAccessToken: 'access-1',
        spotifyRefreshToken: 'refresh-1',
      })
    );

    // One-shot credentials: neither cookie survives the round trip.
    expect(cookieJar.has(STATE_COOKIE)).toBe(false);
    expect(cookieJar.has(VERIFIER_COOKIE)).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // 3. Callback — forged / missing state
  // ---------------------------------------------------------------------------

  it.each([
    ['a forged state', { state: 'not-the-state', cookie: 'state-123' }],
    ['no state at all', { state: '', cookie: 'state-123' }],
    ['no state cookie (expired attempt)', { state: 'state-123', cookie: undefined }],
  ])('rejects %s with error=invalid_state and never calls Spotify', async (_label, scenario) => {
    const fetchMock = spotifyResponses();
    vi.stubGlobal('fetch', fetchMock);

    if (scenario.cookie) mockCookies.set(STATE_COOKIE, scenario.cookie, { path: CONNECT_COOKIE_PATH });
    mockCookies.set(VERIFIER_COOKIE, 'verifier-abc', { path: CONNECT_COOKIE_PATH });

    const response = await callbackRoute(
      callbackRequest({ code: 'auth-code', ...(scenario.state ? { state: scenario.state } : {}) })
    );

    expect(locationOf(response)).toBe(`${SETTINGS}?error=invalid_state`);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockConnectSpotify).not.toHaveBeenCalled();
    expect(cookieJar.has(STATE_COOKIE)).toBe(false);
    expect(cookieJar.has(VERIFIER_COOKIE)).toBe(false);
  });

  it('reports a cancelled authorization instead of a state failure', async () => {
    const response = await callbackRoute(callbackRequest({ error: 'access_denied' }));

    expect(locationOf(response)).toBe(`${SETTINGS}?error=spotify_denied`);
  });

  it('names the 409 case instead of failing generically', async () => {
    vi.stubGlobal('fetch', spotifyResponses());
    mockCookies.set(STATE_COOKIE, 'state-123', { path: CONNECT_COOKIE_PATH });
    mockCookies.set(VERIFIER_COOKIE, 'verifier-abc', { path: CONNECT_COOKIE_PATH });
    mockConnectSpotify.mockResolvedValue({
      ok: false,
      error: { status: 409, code: 'CONFLICT', message: 'Spotify account already linked' },
    });

    const response = await callbackRoute(callbackRequest({ code: 'auth-code', state: 'state-123' }));

    expect(locationOf(response)).toBe(`${SETTINGS}?error=spotify_taken`);
  });

  it.each([
    ['a backend failure', { status: 500, code: 'INTERNAL_ERROR', message: '<script>boom</script>' }],
    ['a network failure', { status: 0, message: 'Network error' }],
  ])('never forwards upstream text into the URL on %s', async (_label, error) => {
    vi.stubGlobal('fetch', spotifyResponses());
    mockCookies.set(STATE_COOKIE, 'state-123', { path: CONNECT_COOKIE_PATH });
    mockCookies.set(VERIFIER_COOKIE, 'verifier-abc', { path: CONNECT_COOKIE_PATH });
    mockConnectSpotify.mockResolvedValue({ ok: false, error });

    const response = await callbackRoute(callbackRequest({ code: 'auth-code', state: 'state-123' }));

    expect(locationOf(response)).toBe(`${SETTINGS}?error=backend_failed`);
    expect(locationOf(response)).not.toContain('message=');
  });
});
