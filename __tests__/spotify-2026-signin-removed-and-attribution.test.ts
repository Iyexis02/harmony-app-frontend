// @vitest-environment node
/**
 * Spotify 2026 — no sign-in affordance left, attribution present, search paginates
 *
 * Run: npx vitest run __tests__/spotify-2026-signin-removed-and-attribution.test.ts
 *
 * Signing in with Spotify is gone for good (Spotify stopped returning `email` in
 * February 2026). These are source-level guards: they fail if a Spotify login button,
 * provider or scope creeps back, if a Spotify-fed surface loses its attribution, or if
 * the artist picker goes back to assuming one big result page.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { SPOTIFY_SEARCH_PAGE_SIZE, hasMoreSearchResults, spotifyArtistUrl } from '@/lib/spotify-public-api';

const read = (relativePath: string) => readFileSync(resolve(__dirname, '..', relativePath), 'utf8');

/**
 * Comments explain *why* Spotify sign-in and the extra scopes were removed, so they
 * legitimately name them. Only executable source is scanned for regressions.
 */
const readCode = (relativePath: string) =>
  read(relativePath)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

const ENTRY_POINTS = [
  'app/login/page.tsx',
  'app/register/page.tsx',
  'app/components/LandingPage.tsx',
  'app/api/auth/[...nextauth]/route.ts',
];

// ---------------------------------------------------------------------------
// 1. Spotify sign-in is gone
// ---------------------------------------------------------------------------

describe('Spotify sign-in removal', () => {
  it.each(ENTRY_POINTS)('%s offers no way to sign in with Spotify', (file) => {
    const source = readCode(file);

    expect(source).not.toMatch(/SpotifyProvider/);
    expect(source).not.toMatch(/signIn\(\s*['"]spotify['"]/i);
    expect(source).not.toMatch(/providers\/spotify/);
    expect(source).not.toMatch(/auth\/callback\/spotify/);
    expect(source).not.toMatch(/spotify-login/);
    // The label the removed buttons carried.
    expect(source).not.toMatch(/continue with spotify/i);
  });

  it('points a stranded legacy account at the password reset instead', () => {
    const source = read('app/login/page.tsx');

    expect(source).toMatch(/href="\/forgot-password"/);
    expect(source).toMatch(/retired/i);
    // The backend returns a generic INVALID_CREDENTIALS on purpose; the hint must not
    // claim to know that a particular address is a Spotify account.
    expect(source).not.toMatch(/this account (was|is) (a )?spotify/i);
  });

  it('the NextAuth route keeps only the email/password provider', () => {
    const source = readCode('app/api/auth/[...nextauth]/route.ts');

    expect(source).toMatch(/CredentialsProvider\(/);
    expect(source).not.toMatch(/next-auth\/providers\/spotify/);
    expect(source).not.toMatch(/spotify-login/);
  });

  it('the connect flow still asks for nothing beyond user-top-read', () => {
    const source = readCode('app/api/spotify/connect/route.ts');

    expect(source).toMatch(/const scopes = \['user-top-read'\];/);
    for (const dropped of ['user-read-email', 'user-read-private', 'user-read-recently-played']) {
      expect(source).not.toContain(dropped);
    }
  });

  it('no page derives the Spotify connection from localStorage any more', () => {
    // A per-device flag goes stale the moment the account is disconnected elsewhere.
    expect(read('app/profile/settings/page.tsx')).not.toMatch(/spotifyLinked/);
  });
});

// ---------------------------------------------------------------------------
// 2. Attribution (Spotify Developer Terms)
// ---------------------------------------------------------------------------

describe('Spotify attribution', () => {
  it.each([
    ['app/components/spotify/SpotifyConnectionCard.tsx', 'connected-account block'],
    ['app/components/spotify/ArtistSearch.tsx', 'artist search results'],
    ['app/components/profile/MusicPreferencesDisplay.tsx', 'synced genres on the profile'],
    ['app/preferences/edit/page.tsx', 'genre preference editor'],
    ['app/onboarding/components/steps/MusicPreferencesStep.tsx', 'onboarding recommendations'],
    ['app/components/TopTracks.tsx', 'top tracks'],
  ])('%s (%s) names Spotify as the source', (file) => {
    expect(read(file)).toMatch(/SpotifyAttribution|SpotifySourceMark/);
  });

  it('the attribution component carries the mark, the statement and a link back', () => {
    const source = read('app/components/spotify/SpotifyAttribution.tsx');

    expect(source).toMatch(/SpotifyIcon/);
    expect(source).toMatch(/provided by Spotify/);
    expect(source).toMatch(/target="_blank"/);
  });

  it('links an artist back to their Spotify page', () => {
    expect(spotifyArtistUrl({ id: 'abc123' })).toBe('https://open.spotify.com/artist/abc123');
    expect(
      spotifyArtistUrl({ id: 'abc123', external_urls: { spotify: 'https://open.spotify.com/artist/real' } })
    ).toBe('https://open.spotify.com/artist/real');
  });
});

// ---------------------------------------------------------------------------
// 3. Search pagination (Spotify caps /search at 10 since February 2026)
// ---------------------------------------------------------------------------

describe('Spotify search pagination', () => {
  it('pages ten at a time', () => {
    expect(SPOTIFY_SEARCH_PAGE_SIZE).toBe(10);
  });

  it('knows when another page is worth fetching', () => {
    const page = (items: number, next: string | null, total: number) => ({
      items: Array.from({ length: items }),
      next,
      total,
    });

    expect(hasMoreSearchResults(page(10, 'https://api.spotify.com/next', 50), 10)).toBe(true);
    // `next` is unset by the backend in places — fall back to the total.
    expect(hasMoreSearchResults(page(10, null, 50), 10)).toBe(true);
    expect(hasMoreSearchResults(page(10, null, 10), 10)).toBe(false);
    expect(hasMoreSearchResults(page(0, null, 0), 0)).toBe(false);
  });

  it('the artist picker requests further pages by offset', () => {
    const source = read('app/components/spotify/ArtistSearch.tsx');

    expect(source).toMatch(/searchArtists\(debouncedSearch, SPOTIFY_SEARCH_PAGE_SIZE, nextOffset\)/);
    expect(source).toMatch(/Load more results/);
    // No caller may ask for the old 20-item page — Spotify clamps it to 10 silently.
    expect(source).not.toMatch(/searchArtists\([^)]*,\s*20\s*[,)]/);
  });
});
