// 執行：node --test test/*.test.js（不需要安裝任何東西）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MB = 1024 * 1024;

function setup({ handler, files = {}, local = {} } = {}) {
  const session = { driveToken: { value: 't', exp: Date.now() + 3600e3 } };
  const area = (data) => ({
    data,
    async get(k) {
      const keys = k === null ? Object.keys(data) : [].concat(k);
      return structuredClone(Object.fromEntries(keys.filter((x) => x in data).map((x) => [x, data[x]])));
    },
    async set(o) {
      Object.assign(data, structuredClone(o));
    },
    async remove(k) {
      for (const x of [].concat(k)) delete data[x];
    },
  });
  Object.assign(local, { settings: { drive: { clientId: 'c', email: 'a@b.c' } }, ...local });
  const calls = [];
  const ctx = {
    console: { ...console, warn() {} },
    URL, URLSearchParams, Blob, Response, structuredClone, setInterval, clearInterval, setTimeout,
    navigator: { locks: { request: (_n, fn) => fn() } },
    chrome: {
      storage: { local: area(local), session: area(session) },
      runtime: { sendMessage: async () => {}, getPlatformInfo() {} },
      identity: {
        getRedirectURL: () => 'https://x.chromiumapp.org/',
        launchWebAuthFlow: async () => {
          throw new Error('User interaction required.');
        },
      },
    },
    fetch: async (url, opts = {}) => {
      const c = { url: decodeURIComponent(String(url).replace(/\+/g, ' ')), method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body };
      calls.push(c);
      return handler(c);
    },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  const load = (f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx);
  load('lib/shared.js');
  ctx.DNMedia = {
    getFile: async (id) => files[id],
    patchFile: async (id, p) => files[id] && Object.assign(files[id], p),
    deleteFile: async (id) => delete files[id],
  };
  load('lib/drive.js');
  return { ctx, local, session, files, calls };
}

const reply = (body, status = 200, headers = {}) => new Response(status === 308 ? null : JSON.stringify(body), { status, headers });
// 模擬 Drive；received 是伺服器已收到的 bytes
function fakeDrive(state = {}) {
  let n = 0;
  state.received ??= 0;
  return (c) => {
    if (c.url.includes('uploadType=resumable')) {
      state.received = 0;
      return reply({}, 200, { Location: 'https://www.googleapis.com/upload/session' });
    }
    if (c.url.endsWith('/upload/session')) {
      const [, start, end, size] = /bytes (?:(\d+)-(\d+)|\*)\/(\d+)/.exec(c.headers['Content-Range']);
      if (start !== undefined) {
        assert.equal(Number(start), state.received);
        state.received = Number(end) + 1;
      }
      state.onChunk?.(state);
      if (state.received === Number(size)) return reply({ id: 'drv', webViewLink: 'https://drive/drv' });
      return reply(null, 308, state.received ? { Range: `bytes=0-${state.received - 1}` } : {});
    }
    if (c.url.includes('?q=')) return reply({ files: [] });
    if (c.method === 'POST') return reply({ id: 'folder' + ++n });
    if (c.url.includes('fields=trashed')) return reply({ trashed: false });
    if (c.url.includes('fields=parents')) return reply({ parents: ['old'] });
    return reply({ id: 'x' });
  };
}
const entry = (over) => ({ id: 'e', createdAt: new Date(2026, 11, 26, 15, 32).getTime(), content: 'hi', project: 'P', attachments: [{ id: 'a', kind: 'video' }], rev: 1, ...over });
const att = (over) => ({ id: 'a', kind: 'video', name: 'x.MP4', mime: 'video/mp4', status: 'waiting', ...over });

test('Markdown：沒有附件的舊心得不變，有附件列出連結', () => {
  const { DN } = setup().ctx;
  const old = entry({ attachments: undefined });
  assert.ok(!DN.entryToMarkdown(old).includes('附件'));
  const md = DN.entryToMarkdown(entry(), [], { a: att({ link: 'https://d/1', driveName: 'n.mp4' }) });
  assert.match(md, /## 附件（Google Drive）\n\n- \[影片 1：n\.mp4\]\(https:\/\/d\/1\)/);
  assert.match(DN.entryToMarkdown(entry()), /- 影片 1（還沒上傳到 Drive）/);
  assert.equal(DN.entryTitle(entry({ content: '' })), '（影片）');
});

test('分段上傳，完成後記下連結、刪原檔、標成待同步', async () => {
  const s = setup({ handler: fakeDrive(), files: { a: { id: 'a', blob: new Blob([new Uint8Array(5 * MB)]) } }, local: { journal: [entry()], 'att:a': att() } });
  assert.equal(await s.ctx.DNDrive.runUploads(), true);
  assert.equal(s.calls.filter((c) => c.method === 'PUT').length, 3);
  assert.equal(s.local['att:a'].status, 'done');
  assert.equal(s.local['att:a'].link, 'https://drive/drv');
  assert.equal(s.local['att:a'].driveName, '2026-12-26-1532-1.mp4');
  assert.equal(s.files.a, undefined);
  assert.equal(s.local.journal[0].dirty, true);
});

test('中斷後從伺服器收到的位置接著傳', async () => {
  const s = setup({
    handler: fakeDrive({ received: 2 * MB }),
    files: { a: { id: 'a', blob: new Blob([new Uint8Array(3 * MB)]), uploadUrl: 'https://www.googleapis.com/upload/session' } },
    local: { journal: [entry()], 'att:a': att({ status: 'uploading', uploadProject: 'P' }) },
  });
  await s.ctx.DNDrive.runUploads();
  assert.deepEqual(s.calls.map((c) => c.headers['Content-Range']), [`bytes */${3 * MB}`, `bytes ${2 * MB}-${3 * MB - 1}/${3 * MB}`]);
  assert.equal(s.local['att:a'].status, 'done');
  assert.equal(s.local['att:a'].project, 'P');
});

test('上傳途中刪掉心得：不寫回紀錄，Drive 上的檔案丟垃圾桶', async () => {
  const st = {};
  const s = setup({ handler: fakeDrive(st), files: { a: { id: 'a', blob: new Blob([new Uint8Array(3 * MB)]) } }, local: { journal: [entry()], 'att:a': att() } });
  st.onChunk = () => {
    delete s.local['att:a'];
    s.local.journal = [];
  };
  assert.equal(await s.ctx.DNDrive.runUploads(), false);
  assert.equal(s.local['att:a'], undefined);
  const trash = s.calls.find((c) => c.method === 'PATCH');
  assert.match(trash.url, /files\/drv/);
  assert.equal(trash.body, '{"trashed":true}');
  assert.deepEqual(s.local.pendingDriveDeletes, []);
});

test('授權過期：保持等待、保留原檔、提示重新連接', async () => {
  const s = setup({ handler: () => reply({}, 401), files: { a: { id: 'a', blob: new Blob(['x']) } }, local: { journal: [entry()], 'att:a': att() } });
  await s.ctx.DNDrive.runUploads();
  assert.equal(s.local['att:a'].status, 'waiting');
  assert.ok(s.files.a);
  assert.equal(s.local.driveState.needsReconnect, true);
});

test('空間不足：標成失敗並保留原檔', async () => {
  const h = fakeDrive();
  const s = setup({
    handler: (c) => (c.url.includes('uploadType') ? reply({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }, 403) : h(c)),
    files: { a: { id: 'a', blob: new Blob(['x']) } },
    local: { journal: [entry()], 'att:a': att() },
  });
  await s.ctx.DNDrive.runUploads();
  assert.equal(s.local['att:a'].status, 'error');
  assert.match(s.local['att:a'].error, /空間不足/);
  assert.ok(s.files.a);
});

test('改專案：檔案搬到新資料夾', async () => {
  const s = setup({ handler: fakeDrive(), local: { journal: [entry({ project: "Q's" })], 'att:a': att({ status: 'done', driveId: 'drv', project: 'P' }) } });
  await s.ctx.DNDrive.runUploads();
  const move = s.calls.find((c) => c.method === 'PATCH');
  assert.match(move.url, /addParents=folder2&removeParents=old/);
  assert.ok(s.calls.some((c) => c.url.includes("name='Q\\'s'")));
  assert.equal(s.local['att:a'].project, "Q's");
});

test('刪除心得：附件排進 Drive 待刪', async () => {
  const s = setup({ local: { journal: [entry()], 'att:a': att({ status: 'done', driveId: 'drv' }) } });
  await s.ctx.DN.store.deleteEntry('e');
  assert.deepEqual(s.local.pendingDriveDeletes, ['drv']);
  assert.equal(s.local['att:a'], undefined);
  assert.deepEqual(s.local.journal, []);
});
