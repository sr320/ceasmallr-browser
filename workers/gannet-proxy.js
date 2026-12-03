/**
 * Optional Cloudflare Worker CORS Range Proxy for gannet.fish.washington.edu
 *
 * Deploy with `wrangler deploy` if you host the static build on GitHub Pages
 * and want browser visitors to stream live BAM/BAI slices directly from gannet.
 * (Local `npm run dev`, `npm run preview`, and `python3 server/app.py` include
 * a built-in `/api/proxy?url=` endpoint and do not need this worker.)
 */

const ALLOWED_HOST = 'gannet.fish.washington.edu';

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range, Content-Type',
        },
      });
    }

    const reqUrl = new URL(request.url);
    const target = reqUrl.searchParams.get('url');
    if (!target) {
      return new Response('Missing ?url= parameter', { status: 400 });
    }

    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return new Response('Invalid URL', { status: 400 });
    }

    if (parsed.hostname !== ALLOWED_HOST) {
      return new Response('Forbidden host', { status: 403 });
    }

    const upstreamHeaders = new Headers();
    upstreamHeaders.set('Accept-Encoding', 'identity');
    const range = request.headers.get('Range');
    if (range) upstreamHeaders.set('Range', range);

    const upstream = await fetch(parsed.toString(), {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: upstreamHeaders,
    });

    const outHeaders = new Headers();
    outHeaders.set('Access-Control-Allow-Origin', '*');
    outHeaders.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, ETag');
    outHeaders.set('Content-Type', 'application/octet-stream');
    for (const h of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      const v = upstream.headers.get(h);
      if (v) outHeaders.set(h, v);
    }

    return new Response(request.method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  },
};
