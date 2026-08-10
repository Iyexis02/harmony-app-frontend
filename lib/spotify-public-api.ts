import type { ArtistSearchResult, TrackSearchResult, GenreSeedsResponse, SpotifyArtist } from '@/types/spotify-public';

// Bare backend origin (no `/api/v1`), matching BACKEND_API_URL / lib/api.ts. Paths below add `/api/v1`.
const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080';

/**
 * Spotify caps `/search` at 10 results per type (default 5) since February 2026 — larger
 * limits are clamped, not rejected. Anything that used to show a 20-item page has to
 * page through with `offset` instead.
 */
export const SPOTIFY_SEARCH_PAGE_SIZE = 10;

/**
 * Whether another page is worth requesting after `loadedCount` items.
 *
 * `next` is the authoritative signal, but the backend unwraps Spotify's paging object and
 * has been seen to pass a null `next` through, so `total` is used as the fallback.
 */
export function hasMoreSearchResults(
  page: { items: unknown[]; next: string | null; total: number },
  loadedCount: number
): boolean {
  if (page.items.length === 0) return false;
  if (page.next) return true;
  return loadedCount < page.total;
}

/** Canonical public URL for an artist — the link back that Spotify attribution requires. */
export function spotifyArtistUrl(artist: Pick<SpotifyArtist, 'id' | 'external_urls'>): string {
  return artist.external_urls?.spotify ?? `https://open.spotify.com/artist/${artist.id}`;
}

/**
 * Search for artists by name/keyword (PUBLIC endpoint - no auth required)
 */
export async function searchArtists(
  query: string,
  limit: number = SPOTIFY_SEARCH_PAGE_SIZE,
  offset: number = 0
): Promise<ArtistSearchResult> {
  if (!query.trim()) {
    return { items: [], limit, offset, total: 0, next: null, previous: null };
  }

  const url = `${API_BASE_URL}/api/v1/spotify/search/artists?query=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to search artists: ${response.statusText}`);
  }

  // Backend response shape: { artists: { items, total, limit, offset, next, previous } }
  const data = await response.json();
  return data.artists as ArtistSearchResult;
}

/**
 * Search for tracks by name/artist/keyword (PUBLIC endpoint - no auth required)
 */
export async function searchTracks(
  query: string,
  limit: number = SPOTIFY_SEARCH_PAGE_SIZE,
  offset: number = 0
): Promise<TrackSearchResult> {
  if (!query.trim()) {
    return { items: [], limit, offset, total: 0, next: null, previous: null };
  }

  const url = `${API_BASE_URL}/api/v1/spotify/search/tracks?query=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to search tracks: ${response.statusText}`);
  }

  // Backend response shape: { tracks: { items, total, limit, offset, next, previous } }
  const data = await response.json();
  return data.tracks as TrackSearchResult;
}

/**
 * Get list of available genre seeds (PUBLIC endpoint - no auth required)
 * This list rarely changes, so consider caching the result
 */
export async function getGenres(): Promise<GenreSeedsResponse> {
  const url = `${API_BASE_URL}/api/v1/spotify/genres`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch genres: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Get detailed artist information by Spotify ID (PUBLIC endpoint - no auth required)
 */
export async function getArtistById(artistId: string): Promise<SpotifyArtist> {
  const url = `${API_BASE_URL}/api/v1/spotify/artists/${artistId}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch artist: ${response.statusText}`);
  }

  return response.json();
}

/**
 * Helper function to get the best image URL from Spotify images array
 * Spotify provides images in multiple sizes (typically 640x640, 320x320, 160x160)
 */
export function getBestImageUrl(images: { url: string; height: number; width: number }[], preferredSize: 'large' | 'medium' | 'small' = 'medium'): string | undefined {
  if (!images || images.length === 0) return undefined;

  const sorted = [...images].sort((a, b) => b.height - a.height);

  if (preferredSize === 'large') {
    return sorted[0]?.url;
  } else if (preferredSize === 'small') {
    return sorted[sorted.length - 1]?.url;
  } else {
    // medium - try to get middle size
    return sorted[Math.floor(sorted.length / 2)]?.url || sorted[0]?.url;
  }
}

/**
 * Format duration from milliseconds to MM:SS
 */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}
