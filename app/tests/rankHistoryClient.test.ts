import { describe, expect, it } from 'vitest';
import { loadRankHistory } from '../src/lib/rankHistoryClient.js';

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('loadRankHistory', () => {
  it('given a history response, then it resolves to its points, oldest first', async () => {
    const fetchImpl = async () => ok({ ok: true, owner: 'a', history: [{ devRank: 2, score: 1, recordedAt: 9 }, { devRank: 5, score: 1, recordedAt: 3 }] });
    await expect(loadRankHistory('/api/devrank-history?owner=a', { fetchImpl })).resolves.toEqual([
      { rank: 5, recordedAt: 3 },
      { rank: 2, recordedAt: 9 },
    ]);
  });

  it('given the URL, then it asks for exactly that URL', async () => {
    const asked: string[] = [];
    const fetchImpl = async (url: string) => {
      asked.push(url);
      return ok({ ok: true, history: [] });
    };
    await loadRankHistory('/base/api/plugin-rank-history?id=x', { fetchImpl });
    expect(asked).toEqual(['/base/api/plugin-rank-history?id=x']);
  });

  it('given an error status, then it rejects', async () => {
    const fetchImpl = async () => new Response('{"ok":false}', { status: 503 });
    await expect(loadRankHistory('/x', { fetchImpl })).rejects.toThrow();
  });

  it('given a network failure (offline), then it rejects', async () => {
    const fetchImpl = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(loadRankHistory('/x', { fetchImpl })).rejects.toThrow();
  });

  it('given a response slower than the timeout, then it rejects instead of waiting', async () => {
    const fetchImpl = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const started = Date.now();
    await expect(loadRankHistory('/x', { fetchImpl, timeoutMs: 50 })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
