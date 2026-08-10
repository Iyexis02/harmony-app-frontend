'use client';

import { AlertCircle, CheckCircle, KeyRound, Loader2, Link as LinkIcon, RefreshCw, Unlink } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';

import { useSpotifyConnection } from '@/app/hooks/useSpotifyConnection';
import { SpotifyIcon } from '@/components/icons/SpotifyIcon';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { authenticatedApiRequest } from '@/lib/api';
import {
  canDisconnectSpotify,
  disconnectWarning,
  isLegacySpotifyAccount,
  isSpotifyLinked,
} from '@/lib/spotifyConnection';
import type { UserGenrePreferencesResponseDto } from '@/types/phase2';

import { SPOTIFY_GREEN, SpotifyAttribution } from './SpotifyAttribution';

/** Where a user revokes our access on Spotify's side — the link back the Terms ask for. */
const SPOTIFY_APPS_URL = 'https://www.spotify.com/account/apps/';

type Props = {
  authProvider: string | undefined;
  /** Banner produced by the OAuth callback's `?success=` / `?error=` redirect. */
  message?: { type: 'success' | 'error'; text: string } | null;
};

export default function SpotifyConnectionCard({ authProvider, message }: Props) {
  const router = useRouter();
  const { data: session } = useSession();
  const token = session?.accessToken;
  const isLegacy = isLegacySpotifyAccount(authProvider);
  // A legacy account's link is its login — probing it would spend a Spotify request to
  // learn something we already know, and the answer would change nothing on screen.
  const { status, isDisconnecting, refresh, disconnect } = useSpotifyConnection({ enabled: !isLegacy });

  const [isConnecting, setIsConnecting] = useState(false);
  const [showDisconnectDialog, setShowDisconnectDialog] = useState(false);
  /** `null` = the genre list could not be read, so we cannot promise there are manual picks. */
  const [manualGenreCount, setManualGenreCount] = useState<number | null>(null);
  const [isCountingGenres, setIsCountingGenres] = useState(false);

  const linked = isSpotifyLinked(status);
  const canDisconnect = canDisconnectSpotify(authProvider, status);
  const warning = disconnectWarning(manualGenreCount);

  /**
   * Manual picks are what survives a disconnect. A user with none drops to a 0 music
   * score, so the count decides how loud the confirmation dialog has to be.
   *
   * The page is capped, so a truncated list cannot prove the absence of manual picks —
   * a user with more synced genres than fit on one page would otherwise be told they
   * have none. Truncation degrades to "cannot verify", never to the loud warning.
   */
  const fetchManualGenreCount = useCallback(async () => {
    if (!token) return;
    setIsCountingGenres(true);
    try {
      const pageSize = 200;
      const result = await authenticatedApiRequest<UserGenrePreferencesResponseDto>(
        `/api/v1/preferences/genres?limit=${pageSize}`,
        token
      );
      if (!result.ok) {
        setManualGenreCount(null);
        return;
      }
      const preferences = result.data.preferences ?? [];
      const manual = preferences.filter((p) => p.source === 'manual_selection').length;
      const truncated = (result.data.total ?? preferences.length) > preferences.length;
      setManualGenreCount(manual === 0 && truncated ? null : manual);
    } finally {
      setIsCountingGenres(false);
    }
  }, [token]);

  const handleConnect = () => {
    setIsConnecting(true);
    window.location.href = '/api/spotify/connect';
  };

  const openDisconnectDialog = () => {
    setManualGenreCount(null);
    setShowDisconnectDialog(true);
    fetchManualGenreCount();
  };

  const handleDisconnect = async () => {
    const result = await disconnect();

    if (!result.ok) {
      // Unreachable while the visibility rule holds: the backend answers 400 only for
      // accounts whose sole login method is Spotify, and those never see this button.
      toast.error(
        result.error.status === 400
          ? 'Spotify is still the only way into this account. Set a password first, or delete the account instead.'
          : 'Could not disconnect Spotify. Please try again.'
      );
      return;
    }

    setShowDisconnectDialog(false);
    // Spotify-derived genres are gone server-side; drop every cached view of them.
    await fetchManualGenreCount();
    router.refresh();
    toast.success('Spotify disconnected. Your manually picked genres are still here.');
  };

  const statusLabel = isLegacy
    ? 'Connected — this is also your sign-in'
    : status === 'loading'
      ? 'Checking…'
      : status === 'connected'
        ? 'Connected'
        : status === 'expired'
          ? 'Access revoked on Spotify'
          : status === 'unreachable'
            ? 'Connected — Spotify is not responding'
            : status === 'disconnected'
              ? 'Not connected'
              : 'Status unavailable';

  // Connecting must stay reachable when the status could not be read — an unverified
  // email 403s the probe, and any unexpected error shape would otherwise strand the
  // user on a card with no action at all. Connecting again is safe: for this account it
  // refreshes the stored tokens, and a Spotify account linked elsewhere is refused by
  // the backend with 409.
  const canConnect =
    !isLegacy &&
    (status === 'disconnected' || status === 'expired' || status === 'unreachable' || status === 'unknown');

  return (
    <Card className="relative overflow-hidden p-6">
      {/* Hairline that only lights up green while a live connection exists */}
      <div
        aria-hidden
        className="absolute inset-x-0 top-0 h-px"
        style={{
          background: linked
            ? `linear-gradient(90deg, transparent, ${SPOTIFY_GREEN}, transparent)`
            : 'transparent',
        }}
      />

      <div className="mb-4 flex items-center gap-2">
        <LinkIcon className="h-5 w-5 text-primary" />
        <h2 className="text-xl font-semibold text-foreground">Connected Accounts</h2>
      </div>

      <div className="space-y-4">
        {message && (
          <div
            className={`flex items-start gap-2 rounded-lg p-3 ${
              message.type === 'success'
                ? 'border border-green-500/20 bg-green-500/10'
                : 'border border-destructive/20 bg-destructive/10'
            }`}>
            {message.type === 'success' ? (
              <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-green-500" />
            ) : (
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
            )}
            <p className={`text-sm ${message.type === 'success' ? 'text-green-500' : 'text-destructive'}`}>
              {message.text}
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/50 p-4">
          <div className="flex items-center gap-3">
            <SpotifyIcon className="h-8 w-8" style={{ color: SPOTIFY_GREEN }} />
            <div>
              <p className="font-medium">Spotify</p>
              <p className="text-sm text-muted-foreground">{statusLabel}</p>
            </div>
          </div>

          {isLegacy ? (
            <Button variant="outline" onClick={() => router.push('/forgot-password')}>
              <KeyRound className="mr-2 h-4 w-4" />
              Set a password
            </Button>
          ) : (
            <div className="flex flex-wrap gap-2">
              {status === 'unknown' && (
                <Button variant="ghost" onClick={refresh}>
                  <RefreshCw className="mr-2 h-4 w-4" />
                  Retry
                </Button>
              )}
              {canConnect && (
                <Button variant="outline" onClick={handleConnect} disabled={isConnecting}>
                  {isConnecting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Connecting…
                    </>
                  ) : status === 'expired' || status === 'unreachable' ? (
                    'Reconnect'
                  ) : (
                    'Connect'
                  )}
                </Button>
              )}
              {canDisconnect && (
                <Button variant="outline" onClick={openDisconnectDialog} disabled={isDisconnecting}>
                  <Unlink className="mr-2 h-4 w-4" />
                  Disconnect
                </Button>
              )}
            </div>
          )}
        </div>

        {isLegacy ? (
          <div className="space-y-2 rounded-lg border border-amber-500/20 bg-amber-500/10 p-4 text-sm">
            <p className="font-medium text-foreground">This account still signs in through Spotify</p>
            <p className="text-muted-foreground">
              Spotify stopped sharing email addresses in February 2026, so signing in with Spotify has been
              retired. Set a password through &quot;Forgot password&quot; — your Spotify link and your synced
              genres stay exactly as they are, your account switches to email sign-in, and disconnecting
              Spotify becomes available.
            </p>
          </div>
        ) : status === 'expired' ? (
          <p className="text-sm text-muted-foreground">
            Spotify is no longer accepting our stored access for your account — usually because access was
            revoked at spotify.com. Reconnect to resume genre syncing, or disconnect to remove the link and
            the genres it produced.
          </p>
        ) : status === 'unreachable' ? (
          <p className="text-sm text-muted-foreground">
            Your account is linked, but we couldn&apos;t reach Spotify with the access we have stored — it is
            either a Spotify outage or access that was withdrawn on their side. Your synced genres are
            untouched. Reconnect to refresh the link, or disconnect to remove it.
          </p>
        ) : status === 'unknown' ? (
          <p className="text-sm text-muted-foreground">
            We couldn&apos;t read your Spotify connection just now. If your email isn&apos;t verified yet,
            verify it first — the connection status lives behind the same gate.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Connect Spotify to turn your listening history into genre preferences. It is a data connection
            only — you sign in to Harmony with your email and password.
          </p>
        )}

        {linked && (
          <SpotifyAttribution href={SPOTIFY_APPS_URL} linkLabel="Manage access on Spotify">
            Connected to Spotify. Your genre profile is derived from your Spotify listening history.
          </SpotifyAttribution>
        )}
      </div>

      {/* Disconnect confirmation */}
      <Dialog open={showDisconnectDialog} onOpenChange={setShowDisconnectDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect Spotify?</DialogTitle>
            <DialogDescription>
              We delete the genres that were synced from Spotify and the access tokens we stored for you.
              Genres you picked yourself are kept, and your recommendations are recalculated straight away.
            </DialogDescription>
          </DialogHeader>

          {isCountingGenres ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Checking which genres you picked yourself…
            </p>
          ) : (
            warning !== 'no-manual-genres' && (
              <p className="text-sm text-muted-foreground">
                {warning === 'unverified'
                  ? 'Heads up: we could not check your genres. If you have no manually picked ones left, your music profile scores 0 — not a neutral 50 — and music is up to 80% of your match score.'
                  : `You keep ${manualGenreCount} manually picked ${manualGenreCount === 1 ? 'genre' : 'genres'}.`}
              </p>
            )
          )}

          {!isCountingGenres && warning === 'no-manual-genres' && (
            <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm">
              <p className="font-medium text-destructive">You have no manually picked genres</p>
              <p className="text-muted-foreground">
                An empty music profile scores <strong>0</strong> on the music dimension — not a neutral 50 —
                and music carries up to <strong>80%</strong> of the match score. Disconnect now and you drop
                to the bottom of everyone&apos;s recommendations without any visible sign of it. Pick a few
                genres first and this doesn&apos;t happen.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDisconnectDialog(false)} disabled={isDisconnecting}>
              Cancel
            </Button>
            {!isCountingGenres && warning === 'no-manual-genres' && (
              <Button onClick={() => router.push('/preferences/edit')} disabled={isDisconnecting}>
                Pick genres first
              </Button>
            )}
            {/* Held until the count lands: a fast click would otherwise destroy the
                genres before the warning that explains the consequence can render. */}
            <Button
              variant="destructive"
              onClick={handleDisconnect}
              disabled={isDisconnecting || isCountingGenres}>
              {isDisconnecting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Disconnecting…
                </>
              ) : (
                'Disconnect Spotify'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
