// Google Drive：登入、把心得附件上傳到「開發筆記／<專案>」、下載、丟垃圾桶。掛在 globalThis.DNDrive。
// 只要求 drive.file 權限：看不到使用者 Drive 裡的其他檔案。
(() => {
  if (globalThis.DNDrive) return;
  const { store } = DN;
  const API = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const FOLDER = 'application/vnd.google-apps.folder';
  const ROOT_NAME = '開發筆記';
  // 必須是 256 KB 的倍數。Chrome 會中斷超過 30 秒沒回應的背景請求，所以不能切太大
  const CHUNK = 2 * 1024 * 1024;

  // kind：auth 要重新連接／network 稍後自動重試／gone 檔案或續傳網址不見了／other
  class DriveError extends Error {
    constructor(kind, message) {
      super(message);
      this.kind = kind;
    }
  }

  // ---------- 登入 ----------
  const redirectUrl = () => chrome.identity.getRedirectURL();

  async function authorize({ clientId, email, interactive }) {
    const state = DN.uid();
    const url =
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUrl(),
        response_type: 'token',
        scope: SCOPE,
        state,
        prompt: interactive ? 'select_account' : 'none',
        ...(email ? { login_hint: email } : {}),
      });
    let back;
    try {
      back = await chrome.identity.launchWebAuthFlow(
        interactive ? { url, interactive: true } : { url, interactive: false, abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 15000 }
      );
    } catch (e) {
      if (!interactive && globalThis.navigator && navigator.onLine === false) throw new DriveError('network', '沒有網路');
      throw new DriveError('auth', interactive ? '沒有完成 Google 登入：' + (e.message || e) : 'Google 登入過期，請到設定頁重新連接。');
    }
    const p = new URLSearchParams(new URL(back).hash.slice(1));
    if (p.get('state') !== state || !p.get('access_token')) {
      throw new DriveError('auth', interactive ? 'Google 沒有允許連接：' + (p.get('error') || '未知原因') : 'Google 登入過期，請到設定頁重新連接。');
    }
    const token = { value: p.get('access_token'), exp: Date.now() + Number(p.get('expires_in') || 3600) * 1000 };
    await chrome.storage.session.set({ driveToken: token });
    return token.value;
  }

  async function getToken() {
    const { driveToken } = await chrome.storage.session.get('driveToken');
    if (driveToken && driveToken.exp > Date.now() + 60e3) return driveToken.value;
    const { drive } = await store.getSettings();
    if (!drive.clientId || !drive.email) throw new DriveError('auth', '還沒連接 Google Drive');
    return authorize({ ...drive, interactive: false });
  }

  // 在設定頁按「連接」時呼叫（會跳出 Google 登入視窗）
  async function connect(clientId) {
    await authorize({ clientId, interactive: true });
    const { user } = await call(API + '/about?fields=user(emailAddress)');
    await store.patchSettings({ drive: { clientId, email: user.emailAddress } });
    await store.remove(['driveFolders', 'driveState']); // 可能換了帳號
    return user.emailAddress;
  }
  async function disconnect() {
    const { drive } = await store.getSettings();
    await store.patchSettings({ drive: { clientId: drive.clientId, email: '' } });
    await chrome.storage.session.remove('driveToken');
    await store.remove(['driveFolders', 'driveState']);
  }

  // ---------- 呼叫 API ----------
  async function request(url, opts = {}, retried = false) {
    const token = await getToken();
    let res;
    try {
      res = await fetch(url, { ...opts, headers: { ...opts.headers, Authorization: `Bearer ${token}` } });
    } catch {
      throw new DriveError('network', '連不上 Google Drive，稍後會自動重試。');
    }
    if (res.ok || res.status === 308) return res;
    if (res.status === 401) {
      await chrome.storage.session.remove('driveToken');
      if (!retried) return request(url, opts, true);
      throw new DriveError('auth', 'Google 登入過期，請到設定頁重新連接。');
    }
    const body = await res.json().catch(() => ({}));
    const err = body.error || {};
    const reason = (err.errors && err.errors[0] && err.errors[0].reason) || '';
    if (res.status === 404 || res.status === 410) throw new DriveError('gone', '在 Drive 找不到檔案');
    if (res.status === 429 || res.status >= 500 || /rateLimit/i.test(reason)) throw new DriveError('network', 'Google Drive 忙線中，稍後會自動重試。');
    if (reason === 'storageQuotaExceeded') throw new DriveError('other', 'Google Drive 空間不足');
    if (reason === 'accessNotConfigured') throw new DriveError('other', 'Google Cloud 專案還沒啟用 Google Drive API');
    throw new DriveError('other', err.message || `Google Drive 回應錯誤（${res.status}）`);
  }
  const call = async (url, opts) => (await request(url, opts)).json();
  const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  // ---------- 資料夾 ----------
  const quote = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

  async function findOrCreate(query, meta) {
    const q = `${query} and mimeType='${FOLDER}' and trashed=false`;
    const { files } = await call(`${API}/files?${new URLSearchParams({ q, fields: 'files(id)', pageSize: '1' })}`);
    if (files.length) return files[0].id;
    return (await call(`${API}/files?fields=id`, json('POST', { ...meta, mimeType: FOLDER }))).id;
  }
  // 記住的資料夾可能已經被使用者刪掉
  async function alive(id) {
    try {
      return !(await call(`${API}/files/${id}?fields=trashed`)).trashed;
    } catch (e) {
      if (e.kind === 'gone') return false;
      throw e;
    }
  }
  // checked：這一輪已經確認過還在的資料夾 id
  async function folderFor(project, checked) {
    const cache = await store.get('driveFolders', { root: '', projects: {} });
    const ok = async (id) => id && (checked.has(id) || ((await alive(id)) && checked.add(id)));
    if (!(await ok(cache.root))) {
      cache.root = await findOrCreate(`appProperties has { key='devNotes' and value='root' }`, {
        name: ROOT_NAME,
        appProperties: { devNotes: 'root' },
      });
      cache.projects = {};
      checked.add(cache.root);
    }
    if (!(await ok(cache.projects[project]))) {
      cache.projects[project] = await findOrCreate(`name=${quote(project)} and '${cache.root}' in parents`, { name: project, parents: [cache.root] });
      checked.add(cache.projects[project]);
    }
    await store.set('driveFolders', cache);
    return cache.projects[project];
  }

  // ---------- 上傳 ----------
  const EXT = { 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv' };
  function driveName(entry, index, att) {
    const fromName = /\.([a-z0-9]{1,5})$/i.exec(att.name || '');
    const ext = fromName ? fromName[1].toLowerCase() : EXT[att.mime] || (att.mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/g, '');
    return `${DN.stamp(entry.createdAt)}-${index + 1}.${ext}`;
  }

  async function startSession(meta, blob, mime) {
    const res = await request(`${UPLOAD}?uploadType=resumable&fields=id,webViewLink`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mime || 'application/octet-stream',
        'X-Upload-Content-Length': String(blob.size),
      },
      body: JSON.stringify(meta),
    });
    return res.headers.get('Location');
  }
  // 308 的 Range: bytes=0-N 代表已收到 N+1 bytes；沒有這個標頭代表還沒收到
  const received = (res) => {
    const m = /-(\d+)$/.exec(res.headers.get('Range') || '');
    return m ? Number(m[1]) + 1 : 0;
  };

  async function sendFile(url, blob, onProgress, resume) {
    let offset = 0;
    if (resume) {
      const res = await request(url, { method: 'PUT', headers: { 'Content-Range': `bytes */${blob.size}` } });
      if (res.status !== 308) return res.json(); // 其實上次已經傳完
      offset = received(res);
    }
    for (;;) {
      const end = Math.min(offset + CHUNK, blob.size);
      const res = await request(url, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes ${offset}-${end - 1}/${blob.size}` },
        body: blob.slice(offset, end),
      });
      if (res.status !== 308) return res.json();
      const next = received(res);
      if (next <= offset) throw new DriveError('network', '上傳沒有進度，稍後會自動重試。');
      offset = next;
      await onProgress(offset / blob.size);
    }
  }

  async function uploadOne(entry, index, att, checked) {
    const file = await DNMedia.getFile(att.id);
    if (!file) throw new DriveError('other', '原檔不在這台電腦的瀏覽器裡');
    const project = entry.project || DN.OVERALL_PROJECT;
    const name = driveName(entry, index, att);
    await store.patchAttachment(att.id, { status: 'uploading', error: '' });
    const onProgress = (progress) => store.patchAttachment(att.id, { progress });

    let done = null;
    let into = att.uploadProject;
    if (file.uploadUrl) {
      try {
        done = await sendFile(file.uploadUrl, file.blob, onProgress, true);
      } catch (e) {
        if (e.kind !== 'gone') throw e; // 續傳網址失效就從頭傳
      }
    }
    if (!done) {
      into = project;
      const meta = { name, parents: [await folderFor(project, checked)] };
      const url = await startSession(meta, file.blob, att.mime);
      await DNMedia.patchFile(att.id, { uploadUrl: url });
      await store.patchAttachment(att.id, { uploadProject: project, progress: 0 });
      done = await sendFile(url, file.blob, onProgress, false);
    }
    const saved = await store.patchAttachment(att.id, {
      status: 'done',
      progress: 1,
      driveId: done.id,
      driveName: name,
      link: done.webViewLink || `https://drive.google.com/file/d/${done.id}/view`,
      project: into,
    });
    // 上傳途中心得被刪掉了
    if (!saved) await store.queueDriveDelete([done.id]);
    await DNMedia.deleteFile(att.id);
    return !!saved;
  }

  // 心得改了專案：檔案搬到新專案的資料夾（連結不變）
  async function moveOne(att, project, checked) {
    const to = await folderFor(project, checked);
    try {
      const { parents = [] } = await call(`${API}/files/${att.driveId}?fields=parents`);
      const from = parents.filter((p) => p !== to).join(',');
      const q = new URLSearchParams({ addParents: to, ...(from ? { removeParents: from } : {}), fields: 'id' });
      await call(`${API}/files/${att.driveId}?${q}`, json('PATCH', {}));
    } catch (e) {
      if (e.kind !== 'gone') throw e;
    }
    await store.patchAttachment(att.id, { project });
  }

  async function trashPending() {
    for (const id of await store.get('pendingDriveDeletes', [])) {
      try {
        await call(`${API}/files/${id}?fields=id`, json('PATCH', { trashed: true }));
      } catch (e) {
        if (e.kind === 'auth' || e.kind === 'network') throw e;
      }
      await navigator.locks.request('dn-drive-deletes', async () => {
        const cur = await store.get('pendingDriveDeletes', []);
        await store.set('pendingDriveDeletes', cur.filter((x) => x !== id));
      });
    }
  }

  let running = false;
  let again = false;
  // 在 service worker 執行。回傳 true 代表有心得拿到新連結，要再同步一次 GitHub
  async function runUploads() {
    if (running) {
      again = true;
      return false;
    }
    const { drive } = await store.getSettings();
    if (!drive.clientId || !drive.email || running) return false;
    running = true;
    const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20e3); // 傳大檔時不要被 Chrome 收掉
    let changed = false;
    try {
      const checked = new Set();
      do {
        again = false;
        await trashPending();
        for (const entry of await store.getJournal()) {
          const refs = entry.attachments || [];
          if (!refs.length) continue;
          const project = entry.project || DN.OVERALL_PROJECT;
          const atts = await store.getAttachments(refs);
          for (const [i, ref] of refs.entries()) {
            const att = atts[ref.id];
            if (!att || att.status === 'error') continue;
            try {
              if (att.status !== 'done') {
                if (await uploadOne(entry, i, att, checked)) {
                  await store.touchEntry(entry.id);
                  changed = true;
                }
              } else if (att.project !== project) {
                await moveOne(att, project, checked);
              }
            } catch (e) {
              // 登入過期、沒網路：保持等待，整批晚點再試
              const later = e.kind === 'auth' || e.kind === 'network';
              if (att.status !== 'done') {
                await store.patchAttachment(att.id, later ? { status: 'waiting' } : { status: 'error', error: e.message || String(e) });
              }
              if (later) throw e;
              console.warn('附件處理失敗', e);
            }
          }
        }
        await trashPending(); // 上傳途中被刪掉的心得
      } while (again);
      await store.remove('driveState');
    } catch (e) {
      console.warn('Drive 上傳暫停', e);
      await store.set('driveState', { error: e.message || String(e), needsReconnect: e.kind === 'auth' });
    } finally {
      clearInterval(keepAlive);
      running = false;
    }
    return changed;
  }

  const download = async (driveId) => (await request(`${API}/files/${driveId}?alt=media`)).blob();

  globalThis.DNDrive = { redirectUrl, connect, disconnect, download, runUploads, driveName };
})();
