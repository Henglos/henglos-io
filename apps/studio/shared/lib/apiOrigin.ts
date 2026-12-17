/**
 * Where the hosting is reached. NEXT_PUBLIC_HIO_API_URL (e.g.
 * https://api.example.com), read at build time, when the studio and the hosting
 * have addresses of their own; unset, this page's origin, with one proxy in
 * front of both sending /io/* to the hosting (the Caddyfile).
 */
const API_URL = (process.env.NEXT_PUBLIC_HIO_API_URL ?? "").replace(/\/+$/, "");

/** The hosting's origin, for a URL: "" (this page's) when the variable is unset. */
export const API_ORIGIN = API_URL;

/** The hosting's full origin (shown to the user, as in `hio driver configure`). */
export const apiOrigin = (): string => API_URL || window.location.origin;

/** The hosting's origin for a WebSocket: ws(s)://… */
export const apiSocketOrigin = (): string => apiOrigin().replace(/^http/, "ws");
