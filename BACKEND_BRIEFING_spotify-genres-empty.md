# Backend briefing — genre sync persists 0 genres while the same account derives 46

**From:** frontend, during live E2E testing of the Spotify 2026 integration on 2026-08-09.
**Audience:** the backend agent on the Spring Boot API (and whoever owns the matching algorithm).
**Priority:** High. Every call returns 200, nothing is logged as an error, and the feature
the matching algorithm depends on silently stores nothing.

---

## 1. The contradiction

One account (`test+sweep01@example.com`), one live Spotify link, four calls, same session:

| Call | Result |
|---|---|
| `GET /api/v1/user` | **200** — link healthy |
| `GET /api/v1/user/artists?limit=10` | **200**, `total: 217`, artists carry genres — e.g. `['power metal','metal','heavy metal','symphonic metal','folk metal']` |
| `GET /api/v1/user/genres?limit=50` | **200**, **46 genres** derived (`alternative metal`, `alternative rock`, `bluegrass`, `celtic rock`, `country`, `emo`, `folk`, `k-pop`, `metal`, `punk`, `rock`, …) |
| `POST /api/v1/preferences/genres/sync?quick=false` | **200** `{"success":true,"genreCount":0}` |

The data is there — the same backend derives 46 genres from it one endpoint over — but the
sync writes **zero** `SPOTIFY_DERIVED` rows. Confirmed in the UI too: the preference list
stayed at the account's 3 pre-existing manual picks before and after the sync, and a
subsequent disconnect had no derived rows to delete. Reproduced twice (through the UI and
directly with curl), several minutes apart.

## 2. Name matching is not a sufficient explanation

Our first hypothesis was that Spotify's free-form genre strings fail to map onto the
canonical catalog. Checked against `GET /api/v1/spotify/genres` (126 entries):

- **8 of the 46 match a catalog entry exactly**: `bluegrass`, `country`, `emo`, `folk`,
  `k-pop`, `metal`, `punk`, `rock`
- 11 match if a space is normalised to a hyphen (adds `hard rock`, `heavy metal`, `hip hop`)

So even under the strictest exact-string mapping, **8 genres should have been persisted**.
`genreCount: 0` cannot be explained by unmatched names alone — something in the
persist/filter step is dropping everything. (Worth checking whether the confidence or
weight threshold, a `quick` flag branch, or a canonical-genre lookup that silently returns
empty is responsible.)

Also worth deciding deliberately: 35 of the 46 genres Spotify actually returns
(`alternative rock`, `celtic rock`, `christian alternative rock`, `symphonic metal`, …)
have no catalog entry at all. Even once the zero-persist bug is fixed, most of a user's
real taste is being discarded at the mapping step.

## 3. A second, separate observation: app-token endpoints return no genres

Client-Credentials endpoints return empty `genres[]` where user-token endpoints do not:

```
GET /api/v1/spotify/search/artists?query=coldplay   → Coldplay genres=[]  Imagine Dragons genres=[]
GET /api/v1/spotify/search/artists?query=taylor+swift → Taylor Swift genres=[]
GET /api/v1/spotify/artists/4gzpq5DPGxSnKTe4SA8HAU  → Coldplay genres=[], followers=null, popularity=90
GET /api/v1/user/artists  (user token)              → genres populated ✔
```

(`Radiohead` and `Nirvana` did come back with genres from search, so it is sparse rather
than absent.) This does not affect genre sync, which uses the user token — but it does
mean the artist-search picker shows blank genre lines under most artists, and any future
feature that leans on app-token artist metadata should not count on `genres` being there.

## 4. Impact

`MatchScoreCalculator` scores the music dimension **0 (not a neutral 50)** with no genre
preferences, and music carries **up to 80%** of the profile score. A user who connects
Spotify and syncs — the flow the whole product funnels them into — currently ends up with
exactly the genres they typed in by hand, i.e. often none, and drops to the bottom of every
ranking with a green "success" message on screen.

## 5. What the frontend changed meanwhile

- An empty sync no longer renders as success: `genreCount: 0` now shows an amber warning
  ("Spotify returned no genres for your listening history… an empty music profile scores 0
  in matching") instead of "Synced 0 genres from Spotify!" in the success style.
- Spotify attribution renders only when Spotify-sourced genres are actually present.

Damage control, not a fix — the frontend cannot make the sync persist anything.

## 6. Suggested next steps

1. Trace `POST /preferences/genres/sync` for a user with a live link and non-empty
   `/user/genres`; find where the 46 become 0.
2. Decide the mapping policy for genres outside the 126-entry catalog (extend the catalog,
   map to a parent genre, or store the raw Spotify string).
3. Stop returning `success: true` with `genreCount: 0` — or document it explicitly so
   clients can react.
4. Revisit the 0-vs-50 rule for an empty music profile while this is unreliable.

## 7. Everything else verified working

Live, end to end, on a production build: authorize with PKCE + `state`, callback, token
exchange, `POST /auth/connect-spotify` (including a genuine **409** when the Spotify account
was already linked to another Harmony account), the connection probe, and
`DELETE /api/v1/users/me/spotify` → **204** which cleared the link and kept all 3 manual
genres. This briefing is only about the genre data.
