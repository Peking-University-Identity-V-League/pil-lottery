import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLiveServer, API_PREFIX } from '../server/live-server.mjs';

test('匿名造型投票独立持久化、排序校验和改票', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'naiwa-'));
  let server, base;
  async function open() {
    server = createLiveServer({ dbPath: join(dir, 'rooms.sqlite') });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = 'http://127.0.0.1:' + server.address().port + API_PREFIX;
  }
  const query = (method = 'GET', body, token = 'a', path = 'votes') =>
    fetch(base + '/naiwa/' + path, { method, headers: { Authorization: 'Bearer ' + token.repeat(64), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    await open();
    for (const ranking of ['ABC', 'LKA', 'JKL', 'MNO', 'PQR', 'STU', 'VWX', 'XWA', '']) assert.equal((await query('POST', { role: 54, ranking })).status, 200);
    for (const ranking of ['AAK', 'JLY', 'YZA', 'XXU', 'XwV', 'KL', 42, 'LHAE']) assert.equal((await query('POST', { role: 54, ranking })).status, 400);
    assert.equal((await query('POST', { role: 55, ranking: 'ABC' })).status, 400);
    assert.equal((await query('POST', { role: 1, ranking: 'LKA' })).status, 200);
    assert.equal((await query('GET', undefined, 'b', 'results')).status, 403);
    assert.deepEqual(await (await query('GET', undefined, 'b')).json(), { votes: {} });
    await server.shutdown(); await open();
    assert.deepEqual(await (await query()).json(), { votes: { 1: 'LKA', 54: '' } });
    await query('DELETE');
    assert.deepEqual(await (await query()).json(), { votes: {} });
    assert.equal((await fetch(base + '/health')).status, 200);
  } finally { await server?.shutdown(); rmSync(dir, { recursive: true, force: true }); }
});
