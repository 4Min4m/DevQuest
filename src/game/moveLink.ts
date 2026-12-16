/**
 * "Move my progress to a new address" (design 08): a backup packed into a link fragment, `#move=<packed>`. The fragment
 * never reaches a server. Loaded only by the Profile's backup panel and by the receiver of such a link.
 */

/** The fragment key: `#move=<packed>`. */
export const MOVE_KEY = 'move';
/** Longer links are refused by some apps and browsers: the learner downloads the file instead. */
export const MAX_LINK_CHARS = 32_000;

const toB64url = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const piped = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(piped).arrayBuffer());
}

/** `1d.<deflated, base64url>` where the browser can compress, `1j.<json, base64url>` otherwise. */
export async function packLink(json: string): Promise<string> {
  const bytes = new TextEncoder().encode(json);
  if (typeof CompressionStream === 'function') return `1d.${toB64url(await through(bytes, new CompressionStream('deflate-raw')))}`;
  return `1j.${toB64url(bytes)}`;
}

/** The backup text from a packed fragment value. Throws a readable error. */
export async function unpackLink(packed: string): Promise<string> {
  const m = /^1([dj])\.([A-Za-z0-9_-]+)$/.exec(packed);
  if (!m) throw new Error('This link does not hold an Opsipelago backup (it may have been cut short).');
  try {
    const bytes = fromB64url(m[2]);
    if (m[1] === 'j') return new TextDecoder().decode(bytes);
    if (typeof DecompressionStream !== 'function') throw new Error('unsupported');
    return new TextDecoder().decode(await through(bytes, new DecompressionStream('deflate-raw')));
  } catch (e) {
    if ((e as Error).message === 'unsupported') throw new Error('This browser cannot unpack the link. Download the backup file at the old address and import it here.');
    throw new Error('This link does not hold an Opsipelago backup (it may have been cut short).');
  }
}

/** The packed value in a URL hash (`#move=...`), or null. */
export function packedFromHash(hash: string): string | null {
  const m = new RegExp(`^#${MOVE_KEY}=(.+)$`).exec(hash);
  return m ? m[1] : null;
}
