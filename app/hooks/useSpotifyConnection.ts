'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';

import { authenticatedApiRequest } from '@/lib/api';
import {
  SPOTIFY_CONNECTION_PROBE_PATH,
  SPOTIFY_DISCONNECT_PATH,
  readConnectionStatus,
  type SpotifyConnectionStatus,
} from '@/lib/spotifyConnection';
import type { ApiResult } from '@/types/auth';

type Options = {
  /**
   * Skip the probe entirely. Used for legacy `SPOTIFY` accounts, where the link is the
   * login itself — reading it back would spend a Spotify request to learn nothing.
   */
  enabled?: boolean;
};

/**
 * Reads the Spotify connection state from the backend and disconnects it.
 *
 * The connection state deliberately does not live in localStorage: it is per-account
 * server state, so a flag in one browser goes stale the moment the user disconnects
 * (or connects) anywhere else — including in the tab next door after a redirect.
 */
export function useSpotifyConnection({ enabled = true }: Options = {}) {
  const { data: session, status: sessionStatus } = useSession();
  const token = session?.accessToken;

  const [status, setStatus] = useState<SpotifyConnectionStatus>('loading');
  const [isDisconnecting, setIsDisconnecting] = useState(false);

  /**
   * Monotonic id of the newest state-changing operation. A probe that resolves after a
   * newer probe (double "Retry") or after a disconnect must not write its stale answer.
   */
  const latestOperation = useRef(0);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    // Hold 'loading' while NextAuth hydrates, otherwise the card flashes
    // "Status unavailable" on every mount before the session arrives.
    if (sessionStatus === 'loading') return;
    if (!token) {
      setStatus('unknown');
      return;
    }

    const operation = ++latestOperation.current;
    const result = await authenticatedApiRequest<unknown>(SPOTIFY_CONNECTION_PROBE_PATH, token);
    if (operation !== latestOperation.current) return;
    setStatus(readConnectionStatus(result));
  }, [enabled, sessionStatus, token]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  /**
   * `DELETE /api/v1/users/me/spotify` — 204 (idempotent). Returns the raw result so the
   * caller can react to the 400 a legacy Spotify-authenticated account gets back.
   */
  const disconnect = useCallback(async (): Promise<ApiResult<void>> => {
    if (!token) {
      return { ok: false, error: { status: 401, message: 'Not authenticated' } };
    }

    const operation = ++latestOperation.current;
    setIsDisconnecting(true);
    try {
      const result = await authenticatedApiRequest<void>(SPOTIFY_DISCONNECT_PATH, token, {
        method: 'DELETE',
      });
      if (result.ok && operation === latestOperation.current) setStatus('disconnected');
      return result;
    } finally {
      setIsDisconnecting(false);
    }
  }, [token]);

  return { status, isDisconnecting, refresh, disconnect };
}
