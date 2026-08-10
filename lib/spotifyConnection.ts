import type { ApiResult } from '@/types/auth';
import { ErrorCode } from '@/types/error';

/**
 * Whether the account currently has a Spotify link, as the backend sees it.
 *
 * - `connected`    — linked and the stored tokens still work.
 * - `expired`      — still linked, but Spotify rejected the tokens (the user revoked
 *                    access at spotify.com/account/apps). The row and the derived genres
 *                    are still there, so disconnecting is still a meaningful action.
 * - `unreachable`  — linked, but the backend could not talk to Spotify at all. Verified
 *                    against a live instance: a link whose stored tokens Spotify refuses
 *                    comes back as 502 `SPOTIFY_UNAVAILABLE`, not the documented 401.
 * - `disconnected` — no Spotify link on the account.
 * - `unknown`      — the backend could not tell us (unverified email, rate limit, network
 *                    error). Never render this as "Not connected": doing so is exactly
 *                    the stale-state bug the localStorage flag used to cause.
 */
export type SpotifyConnectionStatus =
  | 'loading'
  | 'connected'
  | 'expired'
  | 'unreachable'
  | 'disconnected'
  | 'unknown';

/**
 * The endpoint used to ask the backend whether Spotify is linked.
 *
 * There is no `spotifyConnected` field on any profile/auth payload today (see
 * BACKEND_BRIEFING_spotify-connection-state.md), so we probe the Spotify-profile
 * endpoint, which requires a live connection: 200 means linked, and the error code
 * distinguishes "no link" from "link present but tokens rejected". Swap this for the
 * profile field once the backend exposes one — `readConnectionStatus` is the only
 * other place that needs to change.
 */
export const SPOTIFY_CONNECTION_PROBE_PATH = '/api/v1/user';

/** `DELETE` — clears the link, both tokens and every Spotify-derived genre. 204, idempotent. */
export const SPOTIFY_DISCONNECT_PATH = '/api/v1/users/me/spotify';

/**
 * Maps a probe response onto a connection status.
 *
 * 400 `INVALID_ARGUMENT` is the backend saying "User has not connected Spotify" — it
 * checks the stored link before it ever calls Spotify. That ordering is what makes the
 * upstream failures below informative: the backend can only fail to reach Spotify for an
 * account that *has* a link, so `SPOTIFY_UNAVAILABLE` means linked-but-unreachable, not
 * "state unknown". Getting that wrong hid the disconnect action from exactly the users
 * who needed it — the ones whose access was revoked on Spotify's side.
 *
 * A 403 from the email-verification filter, a 429 (which the per-IP limiter can raise
 * before any link check) or a network failure remain genuinely unknown.
 */
export function readConnectionStatus(result: ApiResult<unknown>): SpotifyConnectionStatus {
  if (result.ok) return 'connected';

  const { status, code } = result.error;

  if (code === ErrorCode.SPOTIFY_TOKEN_EXPIRED) return 'expired';
  if (code === ErrorCode.SPOTIFY_UNAVAILABLE) return 'unreachable';
  if (status === 404 || code === ErrorCode.NOT_FOUND) return 'disconnected';
  if (status === 400 && code === ErrorCode.INVALID_ARGUMENT) return 'disconnected';

  return 'unknown';
}

/** A Spotify link exists (working, revoked or unreachable) — there is something to disconnect. */
export function isSpotifyLinked(status: SpotifyConnectionStatus): boolean {
  return status === 'connected' || status === 'expired' || status === 'unreachable';
}

/**
 * Legacy accounts created through the retired Spotify sign-in. They have no password,
 * so `DELETE /users/me/spotify` answers 400 `INVALID_ARGUMENT` for them — they must set
 * a password (which flips them to `EMAIL`) before they can unlink.
 */
export function isLegacySpotifyAccount(authProvider: string | undefined): boolean {
  return authProvider === 'SPOTIFY';
}

/** Show the "Disconnect Spotify" action only for an email account that is actually linked. */
export function canDisconnectSpotify(
  authProvider: string | undefined,
  status: SpotifyConnectionStatus
): boolean {
  return authProvider === 'EMAIL' && isSpotifyLinked(status);
}

/**
 * Genre sources that carry Spotify-derived data and therefore need attribution.
 *
 * `hybrid` counts: it is a manual pick reinforced by listening history, so part of what
 * is shown still comes from Spotify. Only `manual_selection`, `inferred` and `seed_data`
 * are free of it.
 */
export function isSpotifySourcedGenre(source: string): boolean {
  return source === 'spotify_derived' || source === 'hybrid';
}

/**
 * How loud the disconnect confirmation has to be.
 *
 * Disconnecting deletes every Spotify-derived genre. A user left with no genres at all
 * scores **0** on the music dimension — not the neutral 50 — and music is worth up to 80%
 * of the profile score, so they sink to the bottom of every ranking with nothing on screen
 * to explain it. That case gets an explicit warning and an offer to pick genres first.
 */
export type DisconnectWarning = 'no-manual-genres' | 'unverified' | 'safe';

export function disconnectWarning(manualGenreCount: number | null): DisconnectWarning {
  if (manualGenreCount === null) return 'unverified';
  return manualGenreCount === 0 ? 'no-manual-genres' : 'safe';
}
