import { execSync } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

// TEMPORARY (Stage 1): Tailscale-only admin trigger for GitHub Actions single-item refresh.
// Replace in Stage 2/3 with Cloudflare Worker /api/admin/refresh gated by atproto maintainer DID.

const PORT = Number.parseInt(process.env.ADMIN_PORT ?? '4325', 10);
const REPO = process.env.ADMIN_REPO ?? 'ScottKirvan/AwesomeUnreal';
const WORKFLOW = process.env.ADMIN_WORKFLOW ?? 'deploy-pages.yml';
const ALLOWED_ORIGINS = new Set([
  'https://www.scottkirvan.com',
  'https://scottkirvan.github.io',
  'http://localhost:4321',
]);

function resolveGitHubToken(): string {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execSync('gh auth token', { encoding: 'utf8' }).trim();
  } catch {
    throw new Error('Set GITHUB_TOKEN or authenticate gh CLI before starting admin-server.');
  }
}

function setCors(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const token = resolveGitHubToken();

const server = createServer(async (req, res) => {
  setCors(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, { ok: true, admin: true, temporary: true });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/refresh') {
    try {
      const raw = await readBody(req);
      const parsed = raw ? (JSON.parse(raw) as { id?: string; mode?: string }) : {};
      const mode = parsed.mode === 'incremental' || parsed.mode === 'full' ? parsed.mode : 'single';
      const target = parsed.id ?? '';

      if (mode === 'single' && !target) {
        sendJson(res, 400, { error: 'id is required for single refresh' });
        return;
      }

      const ghRes = await fetch(
        `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'User-Agent': 'AwesomeUnreal-AdminServer/0.1',
          },
          body: JSON.stringify({
            ref: 'main',
            inputs: {
              enrich_mode: mode,
              target,
            },
          }),
        },
      );

      if (!ghRes.ok) {
        const text = await ghRes.text();
        sendJson(res, ghRes.status, { error: text || 'GitHub dispatch failed' });
        return;
      }

      sendJson(res, 202, { ok: true, mode, target });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Temporary Tailscale admin server listening on http://127.0.0.1:${PORT}`);
  console.log(`Expose on your tailnet with: tailscale serve --bg ${PORT}`);
});
