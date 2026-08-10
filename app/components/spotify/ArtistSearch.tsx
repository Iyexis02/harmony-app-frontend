'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Search, Music, X, Loader2, ExternalLink } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useDebounce } from '@/app/hooks/useDebounce';
import {
  SPOTIFY_SEARCH_PAGE_SIZE,
  getBestImageUrl,
  hasMoreSearchResults,
  searchArtists,
  spotifyArtistUrl,
} from '@/lib/spotify-public-api';
import type { SpotifyArtist, SelectedArtist } from '@/types/spotify-public';

import { SpotifyAttribution } from './SpotifyAttribution';

type Props = {
  selectedArtists: SelectedArtist[];
  onArtistsChange: (artists: SelectedArtist[]) => void;
  maxSelection?: number;
  placeholder?: string;
};

export default function ArtistSearch({
  selectedArtists,
  onArtistsChange,
  maxSelection = 10,
  placeholder = 'Search for your favorite artists...',
}: Props) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SpotifyArtist[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Spotify returns at most SPOTIFY_SEARCH_PAGE_SIZE hits per request, so more results
  // are reachable only by paging with an offset — never by asking for a bigger limit.
  // `nextOffset` follows Spotify's paging arithmetic (offset + limit), not the number of
  // rows kept, so de-duplication can never make us re-request the same page.
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(SPOTIFY_SEARCH_PAGE_SIZE);

  const debouncedSearch = useDebounce(searchQuery, 400);
  /** Latest query, readable from inside an in-flight "load more" without re-binding it. */
  const debouncedSearchRef = useRef(debouncedSearch);
  debouncedSearchRef.current = debouncedSearch;

  useEffect(() => {
    if (!debouncedSearch.trim()) {
      setSearchResults([]);
      setHasMore(false);
      return;
    }

    let cancelled = false;

    const performSearch = async () => {
      setIsLoading(true);
      setError(null);

      try {
        const result = await searchArtists(debouncedSearch, SPOTIFY_SEARCH_PAGE_SIZE, 0);
        if (cancelled) return;
        setSearchResults(result.items);
        setNextOffset(SPOTIFY_SEARCH_PAGE_SIZE);
        setHasMore(hasMoreSearchResults(result, SPOTIFY_SEARCH_PAGE_SIZE));
      } catch (err) {
        if (cancelled) return;
        setError('Failed to search artists. Please try again.');
        console.error('Artist search error:', err);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    performSearch();
    return () => {
      cancelled = true;
    };
  }, [debouncedSearch]);

  const handleLoadMore = useCallback(async () => {
    if (isLoadingMore || !debouncedSearch.trim()) return;

    const requestedFor = debouncedSearch;
    setIsLoadingMore(true);
    try {
      const result = await searchArtists(debouncedSearch, SPOTIFY_SEARCH_PAGE_SIZE, nextOffset);
      // The query may have moved on while this page was in flight; appending it now
      // would splice results for the previous search into the new list.
      if (requestedFor !== debouncedSearchRef.current) return;
      // Spotify can repeat an entry across page boundaries; de-duplicate on id.
      setSearchResults((current) => {
        const seen = new Set(current.map((a) => a.id));
        return [...current, ...result.items.filter((a) => !seen.has(a.id))];
      });
      const requested = nextOffset + SPOTIFY_SEARCH_PAGE_SIZE;
      setNextOffset(requested);
      setHasMore(hasMoreSearchResults(result, requested));
    } catch (err) {
      setError('Failed to load more artists. Please try again.');
      console.error('Artist search error:', err);
    } finally {
      setIsLoadingMore(false);
    }
  }, [debouncedSearch, isLoadingMore, nextOffset]);

  const handleSelectArtist = (artist: SpotifyArtist) => {
    // Check if artist is already selected
    if (selectedArtists.some((a) => a.id === artist.id)) {
      return;
    }

    // Check max selection limit
    if (selectedArtists.length >= maxSelection) {
      return;
    }

    const selectedArtist: SelectedArtist = {
      id: artist.id,
      name: artist.name,
      imageUrl: getBestImageUrl(artist.images, 'small'),
      genres: artist.genres || [],
    };

    onArtistsChange([...selectedArtists, selectedArtist]);
    setSearchQuery(''); // Clear search after selection
    setSearchResults([]);
    setHasMore(false);
  };

  const handleRemoveArtist = (artistId: string) => {
    onArtistsChange(selectedArtists.filter((a) => a.id !== artistId));
  };

  const showResults = searchQuery.trim() && (isLoading || searchResults.length > 0 || error);

  return (
    <div className="space-y-4">
      {/* Search Input */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4" />
        <Input
          type="text"
          placeholder={placeholder}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-10 pr-10 rounded-full border-border/50"
        />
        {isLoading && (
          <Loader2 className="absolute right-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4 animate-spin" />
        )}
      </div>

      {/* Search Results Dropdown */}
      {showResults && (
        <div className="bg-card border border-border rounded-2xl p-2 max-h-80 overflow-y-auto shadow-lg">
          {error && (
            <div className="px-4 py-3 text-destructive text-sm">
              {error}
            </div>
          )}

          {!error && !isLoading && searchResults.length === 0 && (
            <div className="px-4 py-8 text-center text-muted-foreground text-sm">
              No artists found. Try a different search term.
            </div>
          )}

          {!error && searchResults.length > 0 && (
            <div className="space-y-1">
              {searchResults.map((artist) => {
                const isSelected = selectedArtists.some((a) => a.id === artist.id);
                const isMaxed = selectedArtists.length >= maxSelection;

                return (
                  <div key={artist.id} className="flex items-center gap-1">
                    <button
                      onClick={() => handleSelectArtist(artist)}
                      disabled={isSelected || isMaxed}
                      className={`flex-1 flex items-center gap-3 p-3 rounded-xl transition-colors ${
                        isSelected
                          ? 'bg-primary/10 cursor-default'
                          : isMaxed
                          ? 'opacity-50 cursor-not-allowed'
                          : 'hover:bg-muted cursor-pointer'
                      }`}
                    >
                      {/* Artist Image */}
                      <div className="w-12 h-12 rounded-lg overflow-hidden bg-muted flex-shrink-0">
                        {artist.images && artist.images.length > 0 ? (
                          <img
                            src={getBestImageUrl(artist.images, 'small')}
                            alt={artist.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center">
                            <Music className="w-6 h-6 text-muted-foreground" />
                          </div>
                        )}
                      </div>

                      {/* Artist Info */}
                      <div className="flex-1 text-left">
                        <p className="font-medium text-sm">{artist.name}</p>
                        {artist.genres && artist.genres.length > 0 && (
                          <p className="text-xs text-muted-foreground truncate">
                            {artist.genres.slice(0, 3).join(', ')}
                          </p>
                        )}
                      </div>

                      {/* Selected Indicator */}
                      {isSelected && (
                        <Badge variant="secondary" className="text-xs">
                          Selected
                        </Badge>
                      )}
                    </button>

                    {/* Link back to the artist on Spotify (Spotify Developer Terms) */}
                    <a
                      href={spotifyArtistUrl(artist)}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Open ${artist.name} on Spotify`}
                      className="p-2 rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <ExternalLink className="h-4 w-4" />
                      <span className="sr-only">Open {artist.name} on Spotify</span>
                    </a>
                  </div>
                );
              })}

              {hasMore && (
                <Button
                  variant="ghost"
                  className="w-full"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                >
                  {isLoadingMore ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Loading…
                    </>
                  ) : (
                    'Load more results'
                  )}
                </Button>
              )}
            </div>
          )}

          {!error && searchResults.length > 0 && (
            <SpotifyAttribution className="px-3 py-2" href="https://www.spotify.com" linkLabel="spotify.com">
              Search results provided by Spotify.
            </SpotifyAttribution>
          )}
        </div>
      )}

      {/* Selected Artists */}
      {selectedArtists.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-muted-foreground">
            Selected Artists ({selectedArtists.length}/{maxSelection})
          </p>
          <div className="flex flex-wrap gap-2">
            {selectedArtists.map((artist) => (
              <Badge
                key={artist.id}
                className="pl-2 pr-1 py-1 flex items-center gap-2 rounded-full bg-secondary/20 hover:bg-secondary/30 text-foreground border border-secondary/30"
              >
                {artist.imageUrl && (
                  <img
                    src={artist.imageUrl}
                    alt={artist.name}
                    className="w-5 h-5 rounded-full object-cover"
                  />
                )}
                <span className="text-sm">{artist.name}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 rounded-full hover:bg-destructive/20"
                  onClick={() => handleRemoveArtist(artist.id)}
                >
                  <X className="h-3 w-3" />
                </Button>
              </Badge>
            ))}
          </div>
          <SpotifyAttribution href="https://www.spotify.com" linkLabel="spotify.com">
            Artist names and images provided by Spotify.
          </SpotifyAttribution>
        </div>
      )}
    </div>
  );
}
