// @vitest-environment node
/**
 * Auth forms — credentials must never reach the URL
 *
 * Run: npx vitest run __tests__/auth-forms-no-credential-leak.test.ts
 *
 * A `<form onSubmit={…}>` has no working handler until React hydrates. A submit before
 * that point triggers the browser's native fallback, which defaults to **GET** and writes
 * every field into the query string. Observed live on a production build while a route was
 * still warming up:
 *
 *   http://127.0.0.1:3000/login?email=<the address typed>&password=<the password typed>
 *
 * That lands in browser history, the referrer, and any access log in front of the app.
 * Two defences, both asserted here: the form declares `method="post"` so the fallback can
 * never be a GET, and the submit button stays disabled until `useHydrated()` flips.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8');

/** Forms carrying a password or an account identifier. */
const CREDENTIAL_FORMS = [
  ['app/login/page.tsx', 'login'],
  ['app/register/page.tsx', 'register'],
  ['app/forgot-password/page.tsx', 'forgot password'],
  ['app/reset-password/page.tsx', 'reset password'],
] as const;

/** Authenticated forms — no passwords, but they carry personal data (DOB, bio, location). */
const PERSONAL_DATA_FORMS = [
  'app/onboarding/components/steps/BasicProfileStep.tsx',
  'app/onboarding/components/steps/LocationStep.tsx',
  'app/onboarding/components/steps/PersonalityStep.tsx',
  'app/edit-profile/sections/BasicInfoSection.tsx',
  'app/edit-profile/sections/LocationSection.tsx',
];

describe('credential forms', () => {
  it.each(CREDENTIAL_FORMS)('%s (%s) cannot fall back to a GET submit', (file) => {
    const source = read(file);

    // Every form in the file must be POST — one unguarded `<form onSubmit=` is enough to leak.
    const unguarded = source.match(/<form(?![^>]*method=)[^>]*onSubmit=/g);
    expect(unguarded, `unguarded <form> in ${file}`).toBeNull();
    expect(source).toMatch(/<form method="post"/);
  });

  it.each(CREDENTIAL_FORMS)('%s (%s) holds submit until hydration', (file) => {
    const source = read(file);

    expect(source).toMatch(/import \{ useHydrated \} from '@\/app\/hooks\/useHydrated'/);
    expect(source).toMatch(/const hydrated = useHydrated\(\)/);
    // The submit button must be disabled while handlers are not attached yet.
    expect(source).toMatch(/disabled=\{isLoading \|\| !hydrated\}/);
  });

  it('useHydrated reports false on the server and true only once hydrated', () => {
    const source = read('app/hooks/useHydrated.ts');

    // The server snapshot must be `false` and the client snapshot `true` — that pair is
    // what makes the guard disappear exactly at the hydration boundary.
    expect(source).toMatch(/useSyncExternalStore\(subscribe, getClientSnapshot, getServerSnapshot\)/);
    expect(source).toMatch(/getClientSnapshot = \(\) => true/);
    expect(source).toMatch(/getServerSnapshot = \(\) => false/);
  });
});

describe('authenticated forms with personal data', () => {
  it.each(PERSONAL_DATA_FORMS)('%s does not fall back to a GET submit either', (file) => {
    const source = read(file);

    const unguarded = source.match(/<form(?![^>]*method=)[^>]*onSubmit=/g);
    expect(unguarded, `unguarded <form> in ${file}`).toBeNull();
  });
});
