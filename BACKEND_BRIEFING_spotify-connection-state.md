# Backend briefing — no way to read "is Spotify linked?" without calling Spotify

**From:** frontend (Next.js), while building the Disconnect Spotify UI on `feature/spotify-api-2026`.
**Audience:** the backend agent on the Spring Boot API.
**Priority:** Medium. The feature shipped with a workaround; the workaround costs a Spotify
round trip per settings page load and cannot answer at all for unverified users.

---

## 1. What we needed

`BACKEND_TO_FRONTEND_spotify-disconnect.md` specifies the visibility rule as

> render the "Disconnect Spotify" action only when the user is *both* linked to Spotify
> *and* `authProvider === 'EMAIL'` … `authProvider` comes back in the login response and
> in the profile payload

and, after a successful 204:

> refetch the profile query … the profile no longer shows a connected account

`authProvider` is indeed in both payloads. **The linked/not-linked flag is not.** Neither
`AuthResponseDto` (`token`, `userId`, `email`, `name`, `registrationStage`, `emailVerified`,
`authProvider`) nor `GET /api/v1/onboarding/profile` exposes anything derived from
`users.spotify_id`, and there is no `GET /api/v1/users/me`.

## 2. What the frontend does instead

`lib/spotifyConnection.ts` probes **`GET /api/v1/user`** (the Spotify-profile endpoint,
which requires a live connection) and maps the outcome:

| Response | Interpreted as |
|---|---|
| 200 | `connected` |
| 401 `SPOTIFY_TOKEN_EXPIRED` | `expired` — still linked, tokens revoked at spotify.com |
| 400 `INVALID_ARGUMENT` / 404 | `disconnected` |
| anything else | `unknown` — rendered as "Status unavailable", never as "Not connected" |

Three problems with that:

1. **It calls Spotify.** Every visit to `/profile/settings` burns a `/v1/me` request against
   a Client ID that Development Mode already limits, purely to learn a boolean the database
   holds.
2. **It is blind for unverified users.** `/api/v1/user/**` sits behind `EmailVerificationFilter`,
   so an unverified user gets 403 and the card falls back to "Status unavailable" — even
   though `POST /api/v1/auth/connect-spotify` is exempt, so that same user *can* connect.
3. **Outages are ambiguous.** `SPOTIFY_UNAVAILABLE` (502, circuit breaker) cannot be
   distinguished from "not linked", so the UI has to degrade to `unknown` rather than
   guess wrong.

## 3. What we'd like

Add a derived boolean to the profile payload — `spotify_id IS NOT NULL`, no Spotify call:

```typescript
// GET /api/v1/onboarding/profile
{
  …,
  spotifyConnected: boolean,        // users.spotify_id != null
  spotifyLastSyncAt?: string | null // optional: powers "last synced 3 days ago"
}
```

`/api/v1/onboarding/**` is on the email-verification exempt list, which fixes problem 2 for
free. Mirroring the same field on `AuthResponseDto` would let the session carry it from
login, but the profile payload alone is enough for us.

Once it exists, the frontend change is one function: `readConnectionStatus()` in
`lib/spotifyConnection.ts` reads the field instead of interpreting probe errors, and the
`/api/v1/user` call disappears. `expired` would then come from the existing
`SPOTIFY_TOKEN_EXPIRED` code on sync, which is where it belongs.

## 4. Not blocking

Everything specified in `BACKEND_TO_FRONTEND_spotify-2026-frontend-work.md` is implemented
and working against the documented contracts — this is a cost/robustness issue, not a gap in
the disconnect feature. No other backend change is needed from our side.
