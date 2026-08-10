'use client';

import { useSyncExternalStore } from 'react';

/** Hydration is a one-way transition, so there is nothing to subscribe to. */
const subscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

/**
 * `false` during server render and the first client render, `true` once React has
 * hydrated and event handlers are attached.
 *
 * Use it to hold back a submit button. A `<form onSubmit={…}>` has no working handler
 * until hydration, so a click before that point performs the browser's **native** submit
 * — which defaults to GET and puts every field, passwords included, in the query string.
 * Reproduced live while a route was still warming up: the address bar ended up holding
 * `/login?email=<the address typed>&password=<the password typed>`.
 *
 * Implemented with `useSyncExternalStore` rather than `useState` + `useEffect`: the two
 * snapshots express "server says false, client says true" directly, which is exactly the
 * hydration boundary, and it avoids a state update in an effect.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
}
