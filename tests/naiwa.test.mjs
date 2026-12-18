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
  const query = (method = 'GET', body, token = 'a', path = 'votes', kind = 'naiwa') =>
    fetch(base + '/' + kind + '/' + path, { method, headers: { Authorization: 'Bearer ' + token.repeat(64), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    await open();
    for (const ranking of ['ABC', 'LKA', 'JKL', 'MNO', 'PQR', 'STU', 'VWX', 'XWA', '']) assert.equal((await query('POST', { role: 54, ranking })).status, 200);
    for (const ranking of ['AAK', 'JL4', '25A', 'XXU', 'XwV', 'KK', 42, 'LHAE']) assert.equal((await query('POST', { role: 54, ranking })).status, 400);
    assert.equal((await query('POST', { role: 55, ranking: 'ABC' })).status, 400);
    assert.equal((await query('POST', { role: 1, ranking: 'LKA' })).status, 200);
    assert.equal((await query('GET', undefined, 'b', 'results')).status, 403);
    assert.deepEqual(await (await query('GET', undefined, 'b')).json(), { votes: {} });
    const hunters = (method = 'GET', body, path = 'votes') =>
      query(method, body, 'a', path, 'naiwa-hunters');
    assert.deepEqual(await (await hunters()).json(), { votes: {} });
    assert.equal((await hunters('GET', undefined, 'results')).status, 403);
    for (const role of [0, 37, 54]) assert.equal((await hunters('POST', { role, ranking: 'VWX' })).status, 400);
    for (const ranking of ['VWX', 'XVB']) assert.equal((await hunters('POST', { role: 36, ranking })).status, 200);
    assert.equal((await hunters('POST', { role: 1, ranking: '' })).status, 200);
    await server.shutdown(); await open();
    assert.deepEqual(await (await hunters()).json(), { votes: { 1: '', 36: 'XVB' } });
    assert.equal((await hunters('POST', {role:22, ranking:'5'})).status, 200);
    assert.equal((await hunters('POST', {role:22, ranking:'8'})).status, 400);
    const wax = await (await hunters('GET', undefined, 'standings?role=22')).json();
    assert.equal(wax.counts.length, 33);
    assert.deepEqual(wax.counts[30], [1,0,0]);
    for (const [role, ranking, invalid, count] of [[2,'623','7',32],[19,'7','8',33],[24,'θα0','ι',44],[28,'432','5',30],[11,'ξ','ο',50]]) {
      assert.equal((await hunters('POST', {role, ranking})).status, 200);
      assert.equal((await hunters('POST', {role, ranking:invalid})).status, 400);
      const { counts } = await (await hunters('GET', undefined, 'standings?role='+role)).json();
      assert.equal(counts.length, count);
      assert.deepEqual(counts[count-1], [1,0,0]);
      if (role === 24) assert.deepEqual(counts[36], [0,1,0]);
    }
    await hunters('DELETE');
    assert.deepEqual(await (await hunters()).json(), { votes: {} });
    assert.deepEqual(await (await query()).json(), { votes: { 1: 'LKA', 54: '' } });
    assert.equal((await query('POST', {role:27, ranking:'523'})).status, 200);
    assert.equal((await query('POST', {role:27, ranking:'8'})).status, 400);
    const escape = await (await query('GET', undefined, 'a', 'standings?role=27')).json();
    assert.equal(escape.counts.length, 33);
    assert.deepEqual(escape.counts[30],[1,0,0]);
    assert.equal((await query('POST', {role:45, ranking:'432'})).status, 200);
    assert.equal((await query('POST', {role:45, ranking:'5'})).status, 400);
    const pair = await (await query('GET', undefined, 'a', 'standings?role=45')).json();
    assert.deepEqual(pair.counts.slice(27), [[0,0,1],[0,1,0],[1,0,0]]);
    await query('DELETE');
    assert.deepEqual(await (await query()).json(), { votes: {} });
    assert.equal((await fetch(base + '/health')).status, 200);
  } finally { await server?.shutdown(); rmSync(dir, { recursive: true, force: true }); }
});

test('只在投票后返回本题汇总，同浏览器不重复加票，共享网络允许多位正常用户并限制批量刷同一角色', async () => {
  let clock = Date.now();
  const server = createLiveServer({ now: () => clock });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + API_PREFIX;
  const call = (user, route, body, cookie, kind = 'naiwa') => fetch(base + '/' + kind + '/' + route, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + user.toString(16).padStart(64, '0'), 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const get = (v, role) => call(v, 'standings?role=' + role);
  const write = (v, ranking, role = 1, cookie) => call(v, 'votes', { role, ranking }, cookie);
  try {
    assert.equal((await get(1, 1)).status, 403);
    assert.equal((await (await call(1, 'leader')).json()).leader, null);
    assert.equal((await get(1, 55)).status, 400);
    const first = await write(1, '');
    const header = first.headers.get('set-cookie');
    assert.match(header, /Secure; HttpOnly; SameSite=Strict/);
    const cookie = header.split(';')[0];
    assert.equal((await get(1, 1)).status, 403);
    for (let i = 0; i < 20; i++) assert.equal((await write(1, 'ABC')).status, 200);
    assert.equal((await write(2, 'XCB', 1, cookie)).status, 200);
    assert.equal((await get(2, 1)).status, 403);
    assert.equal((await get(1, 2)).status, 403);
    assert.equal((await call(1, 'standings?role=1', undefined, cookie, 'naiwa-hunters')).status, 403);
    assert.equal((await write(3, 'BXC')).status, 200);
    const data = await (await get(1, 1)).json();
    assert.deepEqual(Object.keys(data).sort(), ['counts','role','total']);
    assert.equal(data.total, 2);
    assert.equal(data.counts.length, 30);
    assert.deepEqual(data.counts[23], [1,1,0]);
    assert.deepEqual(data.counts[1], [1,0,1]);
    assert.deepEqual(data.counts[0], [0,0,0]);
    for (let i = 4; i <= 13; i++) assert.equal((await write(i, 'XBA')).status, 200);
    const slow = await write(14, 'XBA');
    assert.equal(slow.status, 429);
    assert.equal(slow.headers.get('retry-after'), '30');
    assert.equal((await get(14, 1)).status, 403);
    assert.equal((await write(14, 'XBA', 2)).status, 200);
    clock += 31000;
    assert.equal((await write(14, 'XBA')).status, 200);
    for (let i = 3; i <= 16; i++) assert.equal((await write(14, 'CBA', i)).status, 200);
    assert.equal((await write(14, 'CBA', 17)).status, 429);
    const lead = (await (await call(1, 'leader')).json()).leader;
    assert.equal(lead.role, 1);
    assert.equal(lead.code, 'X');
    assert.equal(lead.votes, 13);
    clock += 10000;
    assert.equal((await write(14, 'CBA', 17)).status, 200);
    assert.equal((await write(1, 'Y2A', 9)).status, 200);
    assert.equal((await write(1, 'Y4A', 10)).status, 400);
    assert.equal((await write(1, 'Y5A', 16)).status, 200);
    assert.equal((await write(1, 'Y8A', 16)).status, 400);
    assert.equal((await write(1, '2', 41)).status, 200);
    assert.equal((await write(1, '5', 41)).status, 400);
    const mime = await (await get(1, 41)).json();
    assert.equal(mime.counts.length, 30);
    assert.deepEqual(mime.counts[27], [1,0,0]);
    const expanded = await (await get(1, 9)).json();
    assert.deepEqual(expanded.counts[24], [1,0,0]);
    assert.deepEqual(expanded.counts[27], [0,1,0]);
  } finally { await server.shutdown(); }
});

test('旧三选票和跳过记录无损迁移，选一至三款均可独立提交且空位不入榜', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { createHash } = await import('node:crypto');
  const dir = mkdtempSync(join(tmpdir(), 'naiwa-v2-'));
  const dbPath = join(dir,'rooms.sqlite'), path = dbPath+'.naiwa.sqlite';
  const voter = createHash('sha256').update('a'.repeat(64)).digest('hex');
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE votes(voter TEXT NOT NULL,role INTEGER NOT NULL, ranking TEXT NOT NULL CHECK(length(ranking) IN (0,3)),changed INTEGER NOT NULL, PRIMARY KEY(voter,role)) STRICT, WITHOUT ROWID;
    CREATE INDEX votes_roles ON votes(role,ranking);`);
  const insert = db.prepare('INSERT INTO votes VALUES(?,?,?,?)');
  insert.run(voter, 1,'YBA',101);insert.run(voter,2,'',102);
  db.close();
  let server;
  try {
    for(let phase=0;phase<2;phase++){
      server=createLiveServer({dbPath});server.listen(0,'127.0.0.1');await once(server,'listening');
      const api=(route,body,kind='naiwa')=>fetch('http://127.0.0.1:'+server.address().port+API_PREFIX+'/'+kind+'/'+route,{
        method:body?'POST':'GET',headers:{Authorization:'Bearer '+'a'.repeat(64),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
      const before=await (await api('votes')).json();
      if(phase===0)assert.deepEqual(before.votes,{1:'YBA',2:''});
      else assert.deepEqual(before.votes,{1:'YBA',2:'',3:'C',4:'DC',5:'C'});
      for(const kind of ['naiwa','naiwa-hunters']){
        for(const [role,ranking] of [[3,'ABC'],[3,'D'],[3,'C'],[4,'DC'],[5,'C']])assert.equal((await api('votes',{role,ranking},kind)).status,200);
        for(const ranking of ['CC','DDA','ABCD','#'])assert.equal((await api('votes',{role:3,ranking},kind)).status,400);
        const r=await (await api('standings?role=3',null,kind)).json();
        assert.equal(r.total,1);assert.deepEqual(r.counts[2],[1,0,0]);assert.equal(r.counts.flat().reduce((a,b)=>a+b),1);
        const two=await (await api('standings?role=4',null,kind)).json();
        assert.deepEqual(two.counts[3],[1,0,0]);assert.deepEqual(two.counts[2],[0,1,0]);
        assert.ok((await (await api('leader',null,kind)).json()).leader.code);
      }
      await server.shutdown();server=null;
    }
    const after=new DatabaseSync(path);
    assert.deepEqual(after.prepare('SELECT changed FROM votes WHERE role<=2 ORDER BY role').all().map(r=>r.changed),[101,102]);after.close();
  }finally{await server?.shutdown();rmSync(dir,{recursive:true,force:true})}
});

test('封面人气榜按阵营取五款，按票数、积分和首选排序，改票后不留空位或旧记录', async () => {
  const server = createLiveServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + API_PREFIX;
  const list = async (kind = 'naiwa') => {
    const response = await fetch(base + '/' + kind + '/leader');
    assert.equal(response.status, 200);
    const {leader, top} = await response.json();
    assert.deepEqual(leader, top[0] ?? null);
    return top;
  };
  const vote = async (user, ranking, role = 1, kind = 'naiwa') => {
    const res = await fetch(base + '/' + kind + '/votes', {
      method: 'POST', body: JSON.stringify({role, ranking}),
      headers: {Authorization: 'Bearer ' + user.repeat(64), 'Content-Type': 'application/json'},
    });
    assert.equal(res.status, 200);
  };
  try {
    await vote('a', '');
    assert.deepEqual(await list(), []);
    await vote('a', 'ABC');
    await vote('b', 'DBA');
    await vote('c', 'EF');
    await vote('d', 'EDC');
    await vote('e', 'GHC');
    const winners = await list();
    assert.deepEqual(winners.map(v => [v.code, v.votes, v.points]), [
      ['C',3,3], ['E',2,6], ['D',2,5], ['A',2,4], ['B',2,4],
    ]);
    assert.deepEqual(await list('naiwa-hunters'), []);
    await vote('a', 'A', 11, 'naiwa-hunters');
    assert.deepEqual(await list('naiwa-hunters'), [{role:11, code:'A', votes:1, points:3}]);
    assert.deepEqual(await list(), winners);
    await vote('e','E');
    assert.equal((await list())[0].code, 'E');
    await vote('a','E',2);
    assert.equal((await list())[0].votes, 3);
  } finally { await server.shutdown(); }
});

test('单图只允许管理员按已发布摘要写入，分段完成前不可见，支持保存与重启读取', async () => {
  const {createHash} = await import('node:crypto');
  const sha = b => createHash('sha256').update(b).digest('hex');
  const dir = mkdtempSync(join(tmpdir(), 'naiwa-art-'));
  const key = 'e'.repeat(64), jpeg = Buffer.from('ffd8ffe01234ffd9','hex');
  const options = {dbPath:join(dir,'rooms.sqlite'),photoAdminHash:sha(key),photoIndex:{'s01-01':sha(jpeg)}};
  let server, url;
  async function start(){
    server=createLiveServer(options);server.listen(0,'127.0.0.1');await once(server,'listening');
    url='http://127.0.0.1:'+server.address().port+API_PREFIX+'/naiwa-art/s01-01.jpg';
  }
  const post=(body,offset=0,token=key)=>fetch(url,{method:'POST',body,headers:{
    Authorization:'Bearer '+token,'Content-Type':'image/jpeg','X-Image-Size':String(jpeg.length),'X-Image-Offset':String(offset),
  }});
  try {
    await start();
    assert.equal((await post(jpeg,0,'b'.repeat(64))).status,403);
    assert.equal((await post(Buffer.alloc(jpeg.length))).status,422);
    assert.equal((await post(jpeg.subarray(0,4))).status,202);
    assert.equal((await fetch(url)).status,404);
    assert.equal((await post(jpeg.subarray(4),4)).status,200);
    await server.shutdown();await start();
    assert.equal((await fetch(url.replace('s01','h01'))).status,404);
    assert.equal((await fetch(url,{method:'HEAD'})).headers.get('etag'),'"'+sha(jpeg)+'"');
    const r=await fetch(url);
    assert.equal(r.headers.get('content-type'),'image/jpeg');
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),jpeg);
  } finally {await server.shutdown();rmSync(dir,{recursive:true,force:true});}
});
