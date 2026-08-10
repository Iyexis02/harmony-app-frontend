import { getServerSession } from 'next-auth';
import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { CONNECT_COOKIE_PATH, STATE_COOKIE, VERIFIER_COOKIE } from '@/app/api/spotify/connect/route';
import { connectSpotify } from '@/app/serverActions/auth';

/**
 * Handles Spotify OAuth callback for connecting Spotify to email account
 * GET /api/spotify/connect/callback?code=...
 */
export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);

  if (!session) {
    return NextResponse.redirect(
      new URL('/profile/settings?error=not_authenticated', process.env.NEXTAUTH_URL!)
    );
  }

  if (session.authProvider === 'SPOTIFY') {
    return NextResponse.redirect(
      new URL('/profile/settings?error=already_spotify', process.env.NEXTAUTH_URL!)
    );
  }

  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const error = searchParams.get('error');
  const state = searchParams.get('state');

  // User denied authorization
  if (error === 'access_denied') {
    return NextResponse.redirect(
      new URL('/profile/settings?error=spotify_denied', process.env.NEXTAUTH_URL!)
    );
  }

  if (!code) {
    return NextResponse.redirect(
      new URL('/profile/settings?error=no_code', process.env.NEXTAUTH_URL!)
    );
  }

  // CSRF check: the state must match the one minted in /api/spotify/connect, and the
  // PKCE verifier must still be present. Both cookies are cleared either way so a
  // single authorization round trip cannot be replayed.
  const cookieStore = await cookies();
  const expectedState = cookieStore.get(STATE_COOKIE)?.value;
  const codeVerifier = cookieStore.get(VERIFIER_COOKIE)?.value;
  // Both cookies were written with `path: CONNECT_COOKIE_PATH`. Deleting by name alone
  // expires a cookie on the default path `/`, which does not match — the scoped pair
  // would survive until its 10-minute maxAge and stay replayable.
  cookieStore.delete({ name: STATE_COOKIE, path: CONNECT_COOKIE_PATH });
  cookieStore.delete({ name: VERIFIER_COOKIE, path: CONNECT_COOKIE_PATH });

  if (!expectedState || !state || state !== expectedState || !codeVerifier) {
    console.error('Spotify connect callback rejected: state/verifier mismatch');
    return NextResponse.redirect(
      new URL('/profile/settings?error=invalid_state', process.env.NEXTAUTH_URL!)
    );
  }

  try {
    // Exchange code for tokens
    const tokenResponse = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization:
          'Basic ' +
          Buffer.from(
            `${process.env.SPOTIFY_CLIENT_ID}:${process.env.SPOTIFY_CLIENT_SECRET}`
          ).toString('base64'),
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: `${process.env.NEXTAUTH_URL}/api/spotify/connect/callback`,
        code_verifier: codeVerifier,
      }),
    });

    if (!tokenResponse.ok) {
      const errorData = await tokenResponse.json();
      console.error('Spotify token exchange failed:', errorData);
      return NextResponse.redirect(
        new URL('/profile/settings?error=token_exchange_failed', process.env.NEXTAUTH_URL!)
      );
    }

    const tokens = await tokenResponse.json();

    // Get Spotify user profile to get the Spotify ID
    const profileResponse = await fetch('https://api.spotify.com/v1/me', {
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
      },
    });

    if (!profileResponse.ok) {
      console.error('Failed to fetch Spotify profile');
      return NextResponse.redirect(
        new URL('/profile/settings?error=profile_fetch_failed', process.env.NEXTAUTH_URL!)
      );
    }

    const profile = await profileResponse.json();

    // Call our backend to connect the Spotify account. `account_id` (added to /v1/me in
    // May 2026) is the identifier Spotify wants integrators to link on; `id` is still sent
    // for display and for accounts connected before the field existed.
    const result = await connectSpotify({
      spotifyId: profile.id,
      spotifyAccountId: profile.account_id ?? undefined,
      spotifyAccessToken: tokens.access_token,
      spotifyRefreshToken: tokens.refresh_token,
      spotifyTokenExpiresAt: Date.now() + tokens.expires_in * 1000,
    });

    if (!result.ok) {
      console.error('Backend connection failed:', result.error);
      // 409 CONFLICT means this Spotify account is already linked to a different Harmony
      // account — a dead end the user can act on, so it gets its own message instead of
      // the generic failure. The backend's own text is deliberately not forwarded in the
      // URL: everything shown on the settings page comes from a fixed message table, so
      // a hand-crafted link cannot put arbitrary text in front of the user.
      const reason = result.error.status === 409 ? 'spotify_taken' : 'backend_failed';
      return NextResponse.redirect(
        new URL(`/profile/settings?error=${reason}`, process.env.NEXTAUTH_URL!)
      );
    }

    // Success! Redirect to settings with success message
    return NextResponse.redirect(
      new URL('/profile/settings?success=spotify_connected', process.env.NEXTAUTH_URL!)
    );
  } catch (error: unknown) {
    console.error('Spotify connection error:', error);
    return NextResponse.redirect(
      new URL('/profile/settings?error=unknown', process.env.NEXTAUTH_URL!)
    );
  }
}
