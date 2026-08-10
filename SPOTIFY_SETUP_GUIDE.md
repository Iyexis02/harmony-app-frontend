# Spotify OAuth Setup Guide

**Last updated:** 2026-08-09 (Spotify Web API 2026 changes)

Spotify is a **data connection on an email account**, not a way to sign in. Users register
with email + password and link Spotify afterwards from `/profile/settings`. Signing in with
Spotify was removed in February 2026, when Spotify stopped returning `email` from `/v1/me`.

---

## Step 1: `.env.local`

```bash
# NextAuth Configuration
NEXTAUTH_SECRET=your_nextauth_secret_here
# Must be 127.0.0.1 — Spotify rejects `localhost` as a redirect URI host.
NEXTAUTH_URL=http://127.0.0.1:3000

# Spotify OAuth (the app must be registered at developer.spotify.com)
SPOTIFY_CLIENT_ID=your_spotify_client_id_here
SPOTIFY_CLIENT_SECRET=your_spotify_client_secret_here

# Backend API
BACKEND_API_URL=http://127.0.0.1:8080
NEXT_PUBLIC_API_URL=http://127.0.0.1:8080
```

`NEXTAUTH_URL` is what the connect route uses to build the redirect URI, so it has to match
the dashboard entry character for character.

---

## Step 2: Register the redirect URI

At https://developer.spotify.com/dashboard → your app → **Settings** → **Redirect URIs**,
add exactly one URI for local development:

```
http://127.0.0.1:3000/api/spotify/connect/callback
```

and the production one:

```
https://<your-vercel-domain>/api/spotify/connect/callback
```

There is no longer a NextAuth callback (`/api/auth/callback/spotify`) — the provider was
removed. If that URI is still listed in the dashboard, delete it.

Redirect URIs must be HTTPS or loopback `http://127.0.0.1:PORT`. `http://localhost:3000`
is **rejected**.

---

## Step 3: Open the app at 127.0.0.1

```bash
npm run dev
```

then browse to `http://127.0.0.1:3000` — **not** `http://localhost:3000`. The cookies that
carry the OAuth `state` and PKCE verifier are host-scoped, so mixing the two hosts breaks
the connect flow with `?error=invalid_state`.

---

## What the connect flow does

1. `/api/spotify/connect` mints a `state` and a PKCE verifier into short-lived httpOnly
   cookies scoped to `/api/spotify/connect`, then redirects to Spotify.
2. Spotify redirects back to `/api/spotify/connect/callback`, which verifies `state`,
   exchanges the code (with `code_verifier`), reads `/v1/me` for `id` and `account_id`,
   and posts them to `POST /api/v1/auth/connect-spotify`.
3. On success the user lands on `/profile/settings?success=spotify_connected`.

**Scope:** `user-top-read` only. Genres are derived from `/me/top/artists`; nothing else is
requested. Do not widen the scope list without a feature that needs it.

---

## Development Mode limits (2026)

| Limit | Value |
|---|---|
| Authorized users per Client ID | **5** (add them in the dashboard by email) |
| App owner account | must hold **Spotify Premium** |
| `/search` results | max **10** per request (default 5) — page with `offset` |
| Fields removed from `/v1/me` | `email`, `country`, `product`, `followers`, `explicit_content` |
| Fields removed from artists/tracks | `popularity`, `followers` |

---

## Testing

1. **Connect:** log in with email/password → `/profile/settings` → **Connect** → approve on
   Spotify → back on settings with "Spotify account connected successfully!" and the card
   showing **Connected**.
2. **Sync genres:** `/preferences/edit` → **Sync from Spotify** → genres appear with the
   Spotify mark next to them.
3. **Disconnect:** `/profile/settings` → **Disconnect** → confirm → Spotify-derived genres
   disappear, manual picks stay.
4. **Forged state:** open `/api/spotify/connect/callback?code=x&state=wrong` directly →
   redirects to `/profile/settings?error=invalid_state`.

---

## Troubleshooting

| Symptom | Cause |
|---|---|
| `INVALID_CLIENT: Invalid redirect URI` | Dashboard URI ≠ `${NEXTAUTH_URL}/api/spotify/connect/callback`, or the app was opened on `localhost` |
| `?error=invalid_state` | The state/verifier cookies were missing or stale — the browser host changed, the attempt sat longer than 10 minutes, or the request was forged. Just retry. |
| `?error=backend_failed` | `POST /api/v1/auth/connect-spotify` rejected the link (409 = this Spotify account is already linked elsewhere) |
| Status shows "Status unavailable" | The connection probe is behind the email-verification gate — verify the email first |
| Spotify returns 403 on `/me/top/artists` | The account is not on the app's 5-user allowlist in the dashboard |
