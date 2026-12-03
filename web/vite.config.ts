import https from 'node:https';
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const ALLOWED_HOSTS = new Set(['gannet.fish.washington.edu']);

function handleProxyRequest(req: IncomingMessage, res: ServerResponse): void {
  const reqUrl = new URL(req.url || '/', 'http://localhost');
  const target = reqUrl.searchParams.get('url');
  if (!target) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Missing ?url= parameter' }));
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    res.statusCode = 400;
    res.end('Invalid URL');
    return;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    res.statusCode = 400;
    res.end('Unsupported protocol');
    return;
  }

  if (!ALLOWED_HOSTS.has(parsed.hostname)) {
    res.statusCode = 403;
    res.end(`Host not allowed: ${parsed.hostname}`);
    return;
  }

  const headers: Record<string, string> = {
    'Accept-Encoding': 'identity',
  };
  if (req.headers.range) {
    headers['Range'] = String(req.headers.range);
  }

  const client = parsed.protocol === 'https:' ? https : http;
  const upstream = client.request(
    parsed,
    {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
    },
    (upRes) => {
      res.statusCode = upRes.statusCode || 502;
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, ETag');

      // Forward essential byte-range headers, deliberately omitting Content-Encoding
      // because gannet sends "Content-Encoding: x-gzip" on .bam files which breaks browser Range fetches.
      for (const h of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
        const v = upRes.headers[h];
        if (v !== undefined) res.setHeader(h, v);
      }
      res.setHeader('Content-Type', 'application/octet-stream');

      if (req.method === 'HEAD') {
        upRes.resume();
        res.end();
      } else {
        upRes.pipe(res);
      }
    }
  );

  upstream.on('error', (err) => {
    if (!res.headersSent) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'text/plain');
      res.end(`Upstream proxy error: ${err.message}`);
    }
  });

  upstream.end();
}

function gannetProxyPlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url && req.url.startsWith('/api/proxy')) {
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
        res.end();
        return;
      }
      handleProxyRequest(req, res);
      return;
    }
    next();
  };

  return {
    name: 'gannet-range-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), gannetProxyPlugin()],
  resolve: {
    alias: {
      buffer: 'buffer/',
    },
  },
  define: {
    global: 'globalThis',
  },
  server: {
    port: 5173,
  },
});
