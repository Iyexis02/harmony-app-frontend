import crypto from 'crypto';

import { getServerSession } from 'next-auth';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { authOptions } from '@/app/api/auth/[...nextauth]/route';

/**
 * Initiates Spotify OAuth connection flow for email users
 * GET /api/spotify/connect
 *
 * Authorization Code flow with PKCE and a `state` parameter. The client secret still
 * signs the token exchange in the callback (this is a confidential client), but PKCE
 * binds the redirect to this browser and `state` blocks cross-site request forgery on
 * the callback — without it any site could trigger a connect on a logged-in user.
 */
export const STATE_COOKIE = 'spotify_connect_state';
export const VERIFIER_COOKIE = 'spotify_connect_verifier';

function base64url(buffer: Buffer): string {
  return buffer.toString('base64url');
}

export async function GET() {
  const session = await getServerSession(authOptions);

  if (!session) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  if ((session as any).authProvider === 'SPOTIFY') {
    return NextResponse.json({ error: 'Already using Spotify authentication' }, { status: 400 });
  }

  const spotifyClientId = process.env.SPOTIFY_CLIENT_ID;
  const callbackUrl = `${process.env.NEXTAUTH_URL}/api/spotify/connect/callback`;

  if (!spotifyClientId) {
    return NextResponse.json({ error: 'Spotify not configured' }, { status: 500 });
  }

  // Minimum scopes: the app only reads the user's top artists (for genres) and the
  // public part of /v1/me needed to identify the connected account. `user-read-email`
  // and `user-read-private` were dropped because Spotify stopped returning email,
  // country and product in February 2026, and `user-read-recently-played` was never used.
  const scopes = ['user-top-read'];

  const state = base64url(crypto.randomBytes(32));
  const codeVerifier = base64url(crypto.randomBytes(64));
  const codeChallenge = base64url(crypto.createHash('sha256').update(codeVerifier).digest());

  const params = new URLSearchParams({
    client_id: spotifyClientId,
    response_type: 'code',
    redirect_uri: callbackUrl,
    scope: scopes.join(' '),
    state,
    code_challenge_method: 'S256',
    code_challenge: codeChallenge,
    show_dialog: 'true', // Force user to approve connection
  });

  const cookieStore = await cookies();
  const cookieOptions = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/api/spotify/connect',
    maxAge: 600, // the authorization round trip is short-lived
  };
  cookieStore.set(STATE_COOKIE, state, cookieOptions);
  cookieStore.set(VERIFIER_COOKIE, codeVerifier, cookieOptions);

  const authUrl = `https://accounts.spotify.com/authorize?${params.toString()}`;

  // Redirect to Spotify authorization
  return NextResponse.redirect(authUrl);
}
