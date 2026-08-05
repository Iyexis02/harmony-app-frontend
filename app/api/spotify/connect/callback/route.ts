import { getServerSession } from 'next-auth';
import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

import { authOptions } from '@/app/api/auth/[...nextauth]/route';
import { STATE_COOKIE, VERIFIER_COOKIE } from '@/app/api/spotify/connect/route';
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

  if ((session as any).authProvider === 'SPOTIFY') {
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
  cookieStore.delete(STATE_COOKIE);
  cookieStore.delete(VERIFIER_COOKIE);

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
      return NextResponse.redirect(
        new URL(
          `/profile/settings?error=backend_failed&message=${encodeURIComponent(result.error.message)}`,
          process.env.NEXTAUTH_URL!
        )
      );
    }

    // Success! Redirect to settings with success message
    return NextResponse.redirect(
      new URL('/profile/settings?success=spotify_connected', process.env.NEXTAUTH_URL!)
    );
  } catch (error: any) {
    console.error('Spotify connection error:', error);
    return NextResponse.redirect(
      new URL(
        `/profile/settings?error=unknown&message=${encodeURIComponent(error.message)}`,
        process.env.NEXTAUTH_URL!
      )
    );
  }
}
