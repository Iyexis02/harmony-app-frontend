/**
 * Spotify 2026 — disconnect ("Odspoji Spotify")
 *
 * Run: npx vitest run __tests__/spotify-2026-disconnect.test.tsx
 *
 * Covers:
 *  1. The status mapping and visibility rules in lib/spotifyConnection.
 *  2. useSpotifyConnection: reads the state from the backend, DELETEs the documented
 *     path, and flips to disconnected on 204.
 *  3. SpotifyConnectionCard: Disconnect is offered to a linked EMAIL account, hidden for
 *     a legacy SPOTIFY account (which is pointed at the password migration instead), and
 *     the zero-manual-genres warning appears in the confirmation dialog.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';

import {
  canDisconnectSpotify,
  disconnectWarning,
  isLegacySpotifyAccount,
  isSpotifyLinked,
  readConnectionStatus,
  SPOTIFY_DISCONNECT_PATH,
} from '@/lib/spotifyConnection';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockAuthenticatedApiRequest = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, authenticatedApiRequest: mockAuthenticatedApiRequest };
});

let sessionState: { data: { accessToken?: string } | null; status: string } = {
  data: { accessToken: 'app-jwt' },
  status: 'authenticated',
};
vi.mock('next-auth/react', () => ({ useSession: () => sessionState }));

const mockRouter = { push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => mockRouter }));

const mockToast = { success: vi.fn(), error: vi.fn() };
vi.mock('sonner', () => ({ toast: mockToast }));

const { useSpotifyConnection } = await import('@/app/hooks/useSpotifyConnection');
const { default: SpotifyConnectionCard } = await import('@/app/components/spotify/SpotifyConnectionCard');

/**
 * Routes the two calls the card makes: the connection probe and the genre list.
 * `genres` are the raw preference rows the backend would return.
 */
function mockBackend({
  probe,
  genres = [],
  genreTotal,
}: {
  probe: { ok: boolean; error?: { status: number; code?: string; message: string } };
  genres?: Array<{ genreName: string; source: string }>;
  /** Backend-reported total; larger than `genres.length` means the page was truncated. */
  genreTotal?: number;
}) {
  mockAuthenticatedApiRequest.mockImplementation(async (path: string, _token: string, options?: RequestInit) => {
    if (options?.method === 'DELETE') return { ok: true, data: null };
    if (path.startsWith('/api/v1/preferences/genres')) {
      return { ok: true, data: { total: genreTotal ?? genres.length, preferences: genres } };
    }
    return probe.ok ? { ok: true, data: {} } : { ok: false, error: probe.error };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionState = { data: { accessToken: 'app-jwt' }, status: 'authenticated' };
});

// ---------------------------------------------------------------------------
// 1. Pure rules
// ---------------------------------------------------------------------------

describe('connection status mapping', () => {
  it('reads a live connection from a successful probe', () => {
    expect(readConnectionStatus({ ok: true, data: {} })).toBe('connected');
  });

  it('treats a revoked Spotify token as still linked', () => {
    const result = {
      ok: false as const,
      error: { status: 401, code: 'SPOTIFY_TOKEN_EXPIRED', message: 'expired' },
    };
    expect(readConnectionStatus(result)).toBe('expired');
    expect(isSpotifyLinked(readConnectionStatus(result))).toBe(true);
  });

  it('treats "no Spotify on this account" as disconnected', () => {
    expect(
      readConnectionStatus({ ok: false, error: { status: 400, code: 'INVALID_ARGUMENT', message: 'no spotify' } })
    ).toBe('disconnected');
  });

  it('treats an unreachable Spotify as still linked', () => {
    // Verified against a live backend: a link whose stored tokens Spotify refuses comes
    // back as 502 SPOTIFY_UNAVAILABLE, not the documented 401. The backend checks the
    // stored link *before* calling Spotify (no link answers 400), so an upstream failure
    // proves a link exists — and the user must still be able to unlink it.
    const result = {
      ok: false as const,
      error: { status: 502, code: 'SPOTIFY_UNAVAILABLE', message: 'Spotify service temporarily unavailable' },
    };
    expect(readConnectionStatus(result)).toBe('unreachable');
    expect(isSpotifyLinked('unreachable')).toBe(true);
    expect(canDisconnectSpotify('EMAIL', 'unreachable')).toBe(true);
  });

  it('never guesses when the backend cannot answer', () => {
    // Email-verification gate, rate limiting and network failure must not render as
    // "Not connected" — that is the stale-state bug the localStorage flag caused.
    for (const error of [
      { status: 403, code: 'EMAIL_VERIFICATION_REQUIRED', message: 'verify' },
      { status: 429, code: 'RATE_LIMITED', message: 'slow down' },
      { status: 0, message: 'Network error' },
    ]) {
      expect(readConnectionStatus({ ok: false, error })).toBe('unknown');
    }
  });
});

describe('disconnect visibility rule', () => {
  it('offers disconnect only to a linked EMAIL account', () => {
    expect(canDisconnectSpotify('EMAIL', 'connected')).toBe(true);
    expect(canDisconnectSpotify('EMAIL', 'expired')).toBe(true);
    expect(canDisconnectSpotify('EMAIL', 'disconnected')).toBe(false);
    expect(canDisconnectSpotify('EMAIL', 'unknown')).toBe(false);
  });

  it('hides it from legacy Spotify-authenticated accounts', () => {
    // The endpoint answers 400 INVALID_ARGUMENT for them — they must set a password first.
    expect(canDisconnectSpotify('SPOTIFY', 'connected')).toBe(false);
    expect(isLegacySpotifyAccount('SPOTIFY')).toBe(true);
    expect(isLegacySpotifyAccount('EMAIL')).toBe(false);
  });
});

describe('disconnect warning level', () => {
  it('escalates when nothing manual would be left behind', () => {
    expect(disconnectWarning(0)).toBe('no-manual-genres');
    expect(disconnectWarning(3)).toBe('safe');
    expect(disconnectWarning(null)).toBe('unverified');
  });
});

// ---------------------------------------------------------------------------
// 2. Hook
// ---------------------------------------------------------------------------

describe('useSpotifyConnection', () => {
  it('reads the connection state from the backend, not from localStorage', async () => {
    localStorage.setItem('spotifyLinked:user-A', 'true');
    mockBackend({ probe: { ok: false, error: { status: 400, code: 'INVALID_ARGUMENT', message: 'none' } } });

    const { result } = renderHook(() => useSpotifyConnection());

    await waitFor(() => expect(result.current.status).toBe('disconnected'));
    localStorage.removeItem('spotifyLinked:user-A');
  });

  it('stays "loading" while NextAuth hydrates instead of flashing "unknown"', async () => {
    // The first render of any page has `status: 'loading'` and no token. Reporting
    // "Status unavailable" there would make every visit flicker through a wrong state.
    sessionState = { data: null, status: 'loading' };
    mockBackend({ probe: { ok: true } });

    const { result } = renderHook(() => useSpotifyConnection());

    await waitFor(() => expect(mockAuthenticatedApiRequest).not.toHaveBeenCalled());
    expect(result.current.status).toBe('loading');
  });

  it('does not probe at all when disabled (legacy account)', async () => {
    mockBackend({ probe: { ok: true } });

    const { result } = renderHook(() => useSpotifyConnection({ enabled: false }));

    await waitFor(() => expect(mockAuthenticatedApiRequest).not.toHaveBeenCalled());
    expect(result.current.status).toBe('loading');
  });

  it('DELETEs the documented path and flips to disconnected on 204', async () => {
    mockBackend({ probe: { ok: true } });
    const { result } = renderHook(() => useSpotifyConnection());
    await waitFor(() => expect(result.current.status).toBe('connected'));

    await act(async () => {
      await result.current.disconnect();
    });

    expect(mockAuthenticatedApiRequest).toHaveBeenCalledWith(
      SPOTIFY_DISCONNECT_PATH,
      'app-jwt',
      expect.objectContaining({ method: 'DELETE' })
    );
    expect(SPOTIFY_DISCONNECT_PATH).toBe('/api/v1/users/me/spotify');
    expect(result.current.status).toBe('disconnected');
  });
});

// ---------------------------------------------------------------------------
// 3. Card
// ---------------------------------------------------------------------------

describe('SpotifyConnectionCard', () => {
  it('offers Disconnect to a connected email account', async () => {
    mockBackend({ probe: { ok: true }, genres: [{ genreName: 'rock', source: 'manual_selection' }] });

    render(<SpotifyConnectionCard authProvider="EMAIL" />);

    expect(await screen.findByRole('button', { name: /disconnect/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^connect$/i })).toBeNull();
  });

  it('hides Disconnect from a legacy Spotify account and points at the password migration', async () => {
    mockBackend({ probe: { ok: true } });

    render(<SpotifyConnectionCard authProvider="SPOTIFY" />);

    await waitFor(() => expect(screen.getByText(/still signs in through Spotify/i)).toBeTruthy());
    expect(screen.queryByRole('button', { name: /disconnect/i })).toBeNull();
    expect(screen.getByRole('button', { name: /set a password/i })).toBeTruthy();
  });

  it('warns explicitly when there are no manual genres to fall back on', async () => {
    mockBackend({
      probe: { ok: true },
      genres: [{ genreName: 'indie pop', source: 'spotify_derived' }],
    });

    render(<SpotifyConnectionCard authProvider="EMAIL" />);
    const disconnectButton = await screen.findByRole('button', { name: /disconnect/i });

    act(() => {
      disconnectButton.click();
    });

    expect(await screen.findByText(/no manually picked genres/i)).toBeTruthy();
    // The consequence has to be spelled out: 0, not a neutral 50, and music is most of the score.
    expect(screen.getByText(/not a neutral 50/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /pick genres first/i })).toBeTruthy();
  });

  it('still lets an unverified user connect when the status cannot be read', async () => {
    // GET /api/v1/user sits behind the email-verification filter, so an unverified user
    // gets a 403 and no readable status. Leaving them with no action at all would be a
    // regression: POST /auth/connect-spotify is exempt, so connecting still works.
    mockBackend({
      probe: { ok: false, error: { status: 403, code: 'EMAIL_VERIFICATION_REQUIRED', message: 'verify' } },
    });

    render(<SpotifyConnectionCard authProvider="EMAIL" />);

    expect(await screen.findByRole('button', { name: /^connect$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy();
    // Nothing may be destroyed from a state we could not read.
    expect(screen.queryByRole('button', { name: /disconnect/i })).toBeNull();
  });

  it('does not claim "no manual genres" when the genre page was truncated', async () => {
    // 60 synced genres outrank the manual picks; a capped page that happens to contain
    // none of them must not trigger the irreversible-sounding warning.
    mockBackend({
      probe: { ok: true },
      genres: [{ genreName: 'indie pop', source: 'spotify_derived' }],
      genreTotal: 400,
    });

    render(<SpotifyConnectionCard authProvider="EMAIL" />);
    const disconnectButton = await screen.findByRole('button', { name: /disconnect/i });

    act(() => {
      disconnectButton.click();
    });

    expect(await screen.findByText(/could not check your genres/i)).toBeTruthy();
    expect(screen.queryByText(/no manually picked genres/i)).toBeNull();
  });

  it('keeps quiet when manual genres survive the disconnect', async () => {
    mockBackend({
      probe: { ok: true },
      genres: [
        { genreName: 'rock', source: 'manual_selection' },
        { genreName: 'indie pop', source: 'spotify_derived' },
      ],
    });

    render(<SpotifyConnectionCard authProvider="EMAIL" />);
    const disconnectButton = await screen.findByRole('button', { name: /disconnect/i });

    act(() => {
      disconnectButton.click();
    });

    expect(await screen.findByText(/You keep 1 manually picked genre\./i)).toBeTruthy();
    expect(screen.queryByText(/no manually picked genres/i)).toBeNull();
  });
});
