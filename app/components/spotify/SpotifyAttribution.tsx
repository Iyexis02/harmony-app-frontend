import type { ReactNode } from 'react';

import { SpotifyIcon } from '@/components/icons/SpotifyIcon';

/**
 * Attribution required by the Spotify Developer Terms wherever Spotify-sourced content
 * is displayed: the Spotify mark, an unambiguous statement that the content comes from
 * Spotify, and — where a corresponding entity exists — a link back to it on Spotify.
 *
 * Use it under any surface fed by Spotify data: synced genres, the connected-account
 * block, artist/track search results, top tracks.
 */
type Props = {
  /** Overrides the default "Music data provided by Spotify" line. */
  children?: ReactNode;
  /** Link back to the corresponding content on Spotify (open.spotify.com / spotify.com). */
  href?: string;
  linkLabel?: string;
  className?: string;
};

export const SPOTIFY_GREEN = '#1DB954';

export function SpotifyAttribution({
  children,
  href,
  linkLabel = 'Open in Spotify',
  className = '',
}: Props) {
  return (
    <div className={`flex flex-wrap items-center gap-2 text-xs text-muted-foreground ${className}`}>
      <SpotifyIcon className="h-4 w-4 shrink-0" style={{ color: SPOTIFY_GREEN }} />
      <span>{children ?? 'Music data provided by Spotify'}</span>
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium underline decoration-dotted underline-offset-2 transition-colors hover:text-foreground"
          style={{ color: SPOTIFY_GREEN }}>
          {linkLabel}
        </a>
      )}
    </div>
  );
}

/**
 * Inline marker for a single Spotify-sourced item (a genre row, a search hit).
 * Carries the mark plus an accessible label so the source is never implicit.
 */
export function SpotifySourceMark({ label = 'From Spotify', className = '' }: { label?: string; className?: string }) {
  return (
    <span className={`inline-flex items-center ${className}`} title={label}>
      <SpotifyIcon className="h-3.5 w-3.5" style={{ color: SPOTIFY_GREEN }} />
      <span className="sr-only">{label}</span>
    </span>
  );
}
