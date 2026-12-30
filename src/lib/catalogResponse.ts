import { gzip } from 'node:zlib';
import { promisify } from 'node:util';

const compress = promisify(gzip);

// Compress list responses even when the reverse proxy only compresses HTML.
export async function catalogResponse(request: Request, value: unknown, privateData = false) {
  const json = JSON.stringify(value);
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': privateData ? 'private, no-store' : 'no-store',
    Vary: privateData ? 'Accept-Encoding, Cookie' : 'Accept-Encoding',
  });
  const acceptsGzip = /(?:^|,)\s*gzip\s*(?:,|$)/i.test(request.headers.get('accept-encoding') || '');
  if (json.length < 4096 || !acceptsGzip) return new Response(json, { headers });
  const compressed = await compress(json, { level: 4 });
  headers.set('Content-Encoding', 'gzip');
  return new Response(new Uint8Array(compressed), { headers });
}
