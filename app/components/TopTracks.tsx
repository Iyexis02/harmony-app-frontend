import React from 'react';

import { SpotifyAttribution } from '@/app/components/spotify/SpotifyAttribution';
import { UserTopTracks } from '@/types';

type TopTracksProps = {
  mostListenedTracks: UserTopTracks;
};

const TopTracks = ({ mostListenedTracks }: TopTracksProps) => {
  return (
    <>
      <div>
        {mostListenedTracks?.items?.map((item) => {
          return (
            <div key={item.id} className="flex flex-row gap-4">
              <div className="w-1/3">
                <p className="mr-40"> {item.name} </p>
              </div>
              <div className="w-1/3">
                <p className="flex justify-start">{item.id}</p>
              </div>
              <div className="w-1/3">
                <p className="flex justify-start">{(item.duration_ms / 1000 / 60).toFixed(2)}m</p>
              </div>
            </div>
          );
        })}
      </div>
      {/* Track names and ordering come from Spotify and are rendered for display only —
          nothing here is persisted (Spotify Developer Terms). */}
      <SpotifyAttribution className="mt-6" href="https://www.spotify.com" linkLabel="spotify.com">
        Your top tracks, provided by Spotify.
      </SpotifyAttribution>
      <a href="/profile" className="mt-9">
        {' '}
        back to profile{' '}
      </a>
    </>
  );
};

export default TopTracks;
