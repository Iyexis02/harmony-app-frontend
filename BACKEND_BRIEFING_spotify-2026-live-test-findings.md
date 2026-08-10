# Backend briefing — Spotify 2026 integration, findings from live end-to-end testing

**From:** frontend (Next.js), 2026-08-09.
**Audience:** the backend agent on the Spring Boot API.
**Status of the frontend:** the work described in `BACKEND_TO_FRONTEND_spotify-2026-frontend-work.md`
is complete and verified against a live instance. Nothing below blocks the frontend — it
degrades honestly against every one of these — but item 1 makes the feature pointless for
users, so it needs a backend fix.

**Entry point for this handoff.** The two earlier notes remain as detail annexes:
`BACKEND_BRIEFING_spotify-genres-empty.md` (item 1) and
`BACKEND_BRIEFING_spotify-connection-state.md` (item 4).

---

## How this was tested

Production build of the frontend on `http://127.0.0.1:3000`, backend on `:8080`, a real
Spotify account authorized through the actual OAuth flow (PKCE + `state`, scope
`user-top-read`), account `test+sweep01@example.com`. Not stubs — every call below hit the
live backend and, where relevant, live Spotify.

---

## 1. `POST /preferences/genres/sync` persists 0 genres — **P1, blocking the feature**

One account, one live link, same session, minutes apart:

| Call | Result |
|---|---|
| `GET /api/v1/user` | 200 — link healthy |
| `GET /api/v1/user/artists?limit=10` | 200, `total: 217`, artists carry genres (`['power metal','metal','heavy metal','symphonic metal','folk metal']`) |
| `GET /api/v1/user/genres?limit=50` | 200 — **46 genres derived** |
| `POST /api/v1/preferences/genres/sync?quick=false` | 200 `{"success":true,"genreCount":0}` |

The same backend derives 46 genres from this listening history one endpoint over, but the
sync writes **zero** `SPOTIFY_DERIVED` rows. Verified in the UI as well: the preference list
stayed at the account's 3 pre-existing manual picks, and a subsequent disconnect had no
derived rows to delete. Reproduced twice — through the UI and directly with curl.

**Name mismatch does not explain it.** Against `GET /api/v1/spotify/genres` (126 entries),
**8 of the 46 match a catalog entry exactly**: `bluegrass`, `country`, `emo`, `folk`,
`k-pop`, `metal`, `punk`, `rock` (11 if a space is normalised to a hyphen — adds
`hard rock`, `heavy metal`, `hip hop`). Under even the strictest exact-string mapping, 8
rows should have been written. Something in the persist/filter step drops everything —
worth checking a weight/confidence threshold, the `quick` branch, or a canonical-genre
lookup that silently returns empty.

**Unknown we could not resolve:** whether this is a regression from the 2026 adaptation or
predates it. That changes how urgent it is, so it is worth establishing first.

**Why it matters:** `MatchScoreCalculator` scores music **0 (not a neutral 50)** with no
genre preferences, and music carries up to **80%** of the profile score. A user who
connects Spotify and syncs — the flow the product funnels them into — keeps only the genres
they typed by hand and sinks to the bottom of every ranking.

**Partial mitigation that already exists:** `/api/v1/user/genres` works, so the onboarding
"Recommended for you" step still surfaces real genres and they get saved as
`manual_selection`. Only the standalone "Sync from Spotify" path is dead — which is
unfortunately exactly where users land after connecting in Settings.

## 2. An empty sync reports success — **P1-adjacent, trivial**

`{"success":true,"genreCount":0}` is indistinguishable from a real sync. It is why item 1
went unnoticed. Either return a distinct code, or document `genreCount: 0` explicitly as a
failure signal clients must handle.

## 3. Genre catalog covers a minority of real Spotify genres — **P2, design decision**

35 of the 46 genres Spotify returned have no catalog entry at all: `alternative rock`,
`alternative metal`, `celtic rock`, `christian alternative rock`, `symphonic metal`,
`big room`, … Even once item 1 is fixed, most of a user's actual taste is discarded at the
mapping step. Options: extend the catalog, map to a parent genre, or store the raw Spotify
string alongside the canonical one.

## 4. No way to read "is Spotify linked?" without calling Spotify — **P2**

There is no `spotifyConnected` field on `AuthResponseDto` or `GET /api/v1/onboarding/profile`,
and no `GET /api/v1/users/me`. The frontend therefore probes `GET /api/v1/user` and
interprets the outcome. Costs a Spotify request per settings page view, and returns nothing
usable for an unverified user (the endpoint is behind `EmailVerificationFilter`, while
`POST /auth/connect-spotify` is exempt — so they can connect but cannot see that they are
connected).

Requested: `spotifyConnected: boolean` (`spotify_id IS NOT NULL`, no Spotify call) on the
profile payload, optionally with `spotifyLastSyncAt`. `/api/v1/onboarding/**` is on the
verification-exempt list, which fixes the gated-read problem for free. Full rationale in
`BACKEND_BRIEFING_spotify-connection-state.md`.

## 5. Revoked tokens answer 502, not the documented 401 — **P3, contract/doc mismatch**

`BACKEND_TO_FRONTEND_spotify-disconnect.md` states that a revoked link answers
`SPOTIFY_TOKEN_EXPIRED` (401). Live, an account with a stored link whose tokens Spotify
refuses answers **502 `SPOTIFY_UNAVAILABLE`**:

```
GET /api/v1/user  →  502 {"code":"SPOTIFY_UNAVAILABLE","message":"Spotify service temporarily unavailable"}
```

The frontend now treats both as "linked", because the backend checks the stored link before
calling Spotify (no link answers 400 `INVALID_ARGUMENT`), so an upstream failure still
proves a link exists. **No change is required on our side** — but either the code or the
documentation should be corrected, because the distinction between "outage" and "user
revoked access" is currently unavailable to any client.

Related, seen once: `GET /api/v1/user/artists` returned 502 and then succeeded moments
later on retry — possibly the rate-limit backoff surfacing as an error.

## 6. Client-Credentials endpoints return empty `genres[]` — **P3, informational**

App-token endpoints return no genres where user-token endpoints do:

```
GET /api/v1/spotify/search/artists?query=coldplay      → Coldplay genres=[], Imagine Dragons genres=[]
GET /api/v1/spotify/artists/4gzpq5DPGxSnKTe4SA8HAU     → Coldplay genres=[], followers=null, popularity=90
GET /api/v1/user/artists            (user token)       → genres populated ✔
```

Sparse rather than absent — `Radiohead` and `Nirvana` did come back with genres. Does not
affect sync (user token), but the artist-search picker shows blank genre lines, and future
features should not assume app-token artist metadata carries `genres`.

## 7. Scoring rule worth revisiting — **P3, product**

An empty music profile scoring 0 rather than a neutral 50 was defensible when Spotify
reliably filled the profile. While items 1 and 3 stand, it punishes users for a data gap
they cannot see or control.

---

## What the frontend already does — please do not duplicate

- `genreCount: 0` renders as an amber warning ("Spotify returned no genres for your
  listening history… an empty music profile scores 0 in matching"), not a green success.
- Spotify attribution renders only when Spotify-sourced genres are actually present.
- The connection state is read from the backend (never localStorage), and 400/404, 401, 502
  and everything else are mapped to distinct UI states; unknown never renders as
  "Not connected".
- 409 from `connect-spotify` has its own message ("already linked to a different Harmony
  account") — confirmed live, it fires correctly.
- Disconnect is offered only for `authProvider === 'EMAIL'` with a link, warns explicitly
  when no manual genres would survive, and refetches profile + genres after 204.

## Verified working, no action needed

Authorize with PKCE + `state` → callback → token exchange → `/v1/me` (`account_id` sent) →
`POST /auth/connect-spotify` → 200. A genuine 409 when the Spotify account was already
linked elsewhere. `DELETE /api/v1/users/me/spotify` → **204**, idempotent, cleared the link
and kept all 3 manual genres. `/search` clamps `limit=20` to 10 and paginates correctly by
`offset`.
