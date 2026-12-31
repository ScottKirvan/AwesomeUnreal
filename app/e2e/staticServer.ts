import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

export interface StaticServer {
  origin: string;
  base: string;
  /** Paths under `base` the server was asked for, in order. */
  requests: string[];
  /** Bodies served instead of the built file, keyed by path under `base`, to stand in for a redeploy. */
  overrides: Map<string, string>;
  /** Paths under `base` answered with a 301 to another path under `base`, keeping the query, as the Worker does for moved pages. */
  redirects: Map<string, string>;
  close: () => Promise<void>;
}

export interface StaticServerOptions {
  distDir: string;
  base: string;
  /** Paths under `base` that answer 500, to simulate a broken deploy. */
  failingPaths?: readonly string[];
  /** Absolute paths answered with 200 and a fresh body each time, standing in for Worker routes. */
  dynamicPaths?: readonly string[];
}

function isFile(file: string): boolean {
  return existsSync(file) && statSync(file).isFile();
}

// Mirrors GitHub Pages: a file's own path is 200, "dir/" serves dir/index.html,
// "dir" redirects to "dir/", and anything else is 404 with the site's 404.html.
export async function startStaticServer(options: StaticServerOptions): Promise<StaticServer> {
  const { distDir, base } = options;
  const failing = new Set(options.failingPaths ?? []);
  const dynamic = new Set(options.dynamicPaths ?? []);
  let dynamicCount = 0;
  const requests: string[] = [];
  const overrides = new Map<string, string>();
  const redirects = new Map<string, string>();

  const server: Server = createServer((request, response) => {
    const { pathname, search } = new URL(request.url ?? '/', 'http://localhost');
    const send = (status: number, file: string) => {
      response.writeHead(status, {
        'content-type': contentTypes[path.extname(file)] ?? 'application/octet-stream',
      });
      response.end(readFileSync(file));
    };

    if (dynamic.has(pathname)) {
      dynamicCount += 1;
      response.writeHead(200, { 'content-type': contentTypes['.json'] });
      response.end(JSON.stringify({ path: pathname, n: dynamicCount }));
      return;
    }
    if (pathname === base.slice(0, -1)) {
      response.writeHead(301, { location: base });
      response.end();
      return;
    }
    if (!pathname.startsWith(base)) {
      response.writeHead(404);
      response.end();
      return;
    }

    const relative = decodeURIComponent(pathname.slice(base.length));
    requests.push(relative);
    if (failing.has(relative)) {
      response.writeHead(500);
      response.end();
      return;
    }
    const override = overrides.get(relative);
    if (override !== undefined) {
      response.writeHead(200, { 'content-type': contentTypes['.html'] });
      response.end(override);
      return;
    }
    const moved = redirects.get(relative);
    if (moved !== undefined) {
      response.writeHead(301, { location: `${base}${moved}${search}` });
      response.end();
      return;
    }

    const target = path.join(distDir, relative);
    if (relative !== '' && !relative.endsWith('/') && existsSync(target) && statSync(target).isDirectory()) {
      response.writeHead(301, { location: `${pathname}/` });
      response.end();
      return;
    }

    const file = relative === '' || relative.endsWith('/') ? path.join(target, 'index.html') : target;
    if (isFile(file)) return send(200, file);

    const notFound = path.join(distDir, '404.html');
    if (isFile(notFound)) return send(404, notFound);
    response.writeHead(404);
    response.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    base,
    requests,
    overrides,
    redirects,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}
