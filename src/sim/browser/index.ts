/**
 * The in-app web browser. Pages are fetched through the same simulated HTTP stack as curl (DNS, routes,
 * firewalls, TLS, running services), so a stopped service or a blocked port breaks a page the way it does
 * in a real browser. A web app with its own UI (Prometheus, later Grafana...) answers a browser request with
 * a page model: plain JSON data under `PAGE_TYPE` that the UI draws (`src/ui/browser/`). Everything else
 * (an nginx index.html, JSON, text) is shown as the server sent it.
 */
import { httpRequest, parseUrl } from '../net';
import type { SimState } from '../state';

/** Content type of a page model; only the browser asks for it (in its Accept header). */
export const PAGE_TYPE = 'application/vnd.devquest.page+json';

/** A page model: `app` picks the renderer, the rest is the app's own data. */
export interface WebPage {
  app: string;
  title: string;
  [key: string]: unknown;
}

export type BrowseResult =
  | { kind: 'page'; url: string; status: number; page: WebPage }
  | { kind: 'html'; url: string; status: number; html: string }
  | { kind: 'text'; url: string; status: number; text: string }
  | { kind: 'error'; url: string; code: string; title: string; detail: string };

/** A web app with a UI: tells the browser where its running instances are (the bookmarks bar). */
export interface WebApp {
  id: string;
  title: string;
  icon: string;
  /** Home URLs of the instances reachable from this machine right now. */
  homes(state: SimState): string[];
}

const apps: WebApp[] = [];

/** Called by a pack when it loads. */
export function registerWebApp(app: WebApp): void {
  if (!apps.some((a) => a.id === app.id)) apps.push(app);
}

/** Every registered web app (the catalog lists them). */
export function allWebApps(): WebApp[] {
  return [...apps];
}

export interface Bookmark {
  app: string;
  title: string;
  icon: string;
  url: string;
}

/** One bookmark per running instance of every registered web app. */
export function bookmarks(state: SimState): Bookmark[] {
  return apps.flatMap((a) => a.homes(state).map((url) => ({ app: a.id, title: a.title, icon: a.icon, url })));
}

/** Does a browser request ask for a page model? (Used by app handlers.) */
export const wantsPage = (headers: Record<string, string> | undefined): boolean => !!headers?.accept?.includes(PAGE_TYPE);

/** A normalised address for the address bar: scheme added, nothing else changed. */
export function normaliseUrl(raw: string): string {
  const t = raw.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : 'http://' + t;
}

const MAX_REDIRECTS = 5;

/** Load a URL the way a browser would: follow redirects, then hand back a page, a document or an error page. */
export function browse(state: SimState, raw: string): BrowseResult {
  let url = normaliseUrl(raw);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!/^https?:\/\//i.test(url)) return failure(url, 'ERR_UNKNOWN_URL_SCHEME', 'This address can’t be opened', 'The simulated browser opens http:// and https:// addresses.');
    const req = parseUrl(url);
    if (!req) return failure(url, 'ERR_INVALID_URL', 'This address is not valid', `“${raw}” is not a web address.`);
    req.headers = { accept: `${PAGE_TYPE}, text/html;q=0.9, */*;q=0.8`, 'user-agent': 'DevQuest-Browser/1.0', host: req.port === 80 || req.port === 443 ? req.host : `${req.host}:${req.port}` };
    const r = httpRequest(state, req, { silent: true });
    if (r.kind === 'error') return networkError(url, req.host, r.code, r.message);
    const { status, body = '', headers = {} } = r.res;
    const header = (name: string) => Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1];
    if (status >= 300 && status < 400) {
      const to = header('location') ?? /href="([^"]+)"/.exec(body)?.[1];
      if (to) {
        url = new URL(to, url).toString();
        continue;
      }
    }
    const type = header('content-type') ?? '';
    if (type.startsWith(PAGE_TYPE)) {
      try {
        return { kind: 'page', url, status, page: JSON.parse(body) as WebPage };
      } catch {
        return { kind: 'text', url, status, text: body };
      }
    }
    if (type.includes('html') || /^\s*(<!doctype html|<html)/i.test(body)) return { kind: 'html', url, status, html: body };
    if (type.includes('json')) {
      try {
        return { kind: 'text', url, status, text: JSON.stringify(JSON.parse(body), null, 2) };
      } catch {
        /* show as sent */
      }
    }
    return { kind: 'text', url, status, text: body };
  }
  return failure(url, 'ERR_TOO_MANY_REDIRECTS', 'This page isn’t working', 'The server redirected too many times.');
}

const failure = (url: string, code: string, title: string, detail: string): BrowseResult => ({ kind: 'error', url, code, title, detail });

/** curl's exit codes, shown the way a browser shows them. */
function networkError(url: string, host: string, code: number, message: string): BrowseResult {
  switch (code) {
    case 6:
      return failure(url, 'DNS_PROBE_FINISHED_NXDOMAIN', 'This site can’t be reached', `${host}’s server IP address could not be found.`);
    case 7:
      return failure(url, 'ERR_CONNECTION_REFUSED', 'This site can’t be reached', `${host} refused to connect. Is the service running and listening on that port?`);
    case 28:
      return failure(url, 'ERR_CONNECTION_TIMED_OUT', 'This site can’t be reached', `${host} took too long to respond. A firewall or a missing route may be dropping the traffic.`);
    case 52:
      return failure(url, 'ERR_EMPTY_RESPONSE', 'This page isn’t working', `${host} didn’t send any data.`);
    case 35:
      return failure(url, 'ERR_SSL_PROTOCOL_ERROR', 'This site can’t provide a secure connection', `${host} sent an invalid response.`);
    case 51:
    case 60:
      return failure(url, 'NET::ERR_CERT_AUTHORITY_INVALID', 'Your connection is not private', `The certificate of ${host} is not trusted: ${message}`);
    default:
      return failure(url, 'ERR_FAILED', 'This page can’t be loaded', message);
  }
}
