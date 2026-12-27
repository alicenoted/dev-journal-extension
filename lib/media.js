// 心得附件（圖片、影片）：原檔先放 IndexedDB，上傳到 Drive 之後才刪掉。
// 擴充頁面與 service worker 共用，掛在 globalThis.DNMedia。add() 要畫縮圖，只能在頁面裡用。
(() => {
  if (globalThis.DNMedia) return;
  const { store } = DN;
  const THUMB = 480; // 縮圖長邊（px）

  // ---------- IndexedDB：{ id, blob, uploadUrl, createdAt } ----------
  let dbPromise = null;
  function db() {
    dbPromise ||= new Promise((resolve, reject) => {
      const req = indexedDB.open('dev-notes', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('files', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
    return dbPromise;
  }
  async function tx(mode, fn) {
    const t = (await db()).transaction('files', mode);
    const req = fn(t.objectStore('files'));
    return new Promise((resolve, reject) => {
      t.oncomplete = () => resolve(req.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  }
  const getFile = (id) => tx('readonly', (s) => s.get(id));
  const putFile = (rec) => tx('readwrite', (s) => s.put(rec));
  const deleteFile = (id) => tx('readwrite', (s) => s.delete(id));
  async function patchFile(id, patch) {
    const cur = await getFile(id);
    if (cur) await putFile({ ...cur, ...patch });
  }

  // ---------- 加入檔案 ----------
  function kindOf(file) {
    if (file.type.startsWith('image/')) return 'image';
    if (file.type.startsWith('video/')) return 'video';
    if (file.type) return '';
    // 有些系統不會給檔案類型
    if (/\.(png|jpe?g|gif|webp|avif|heic|bmp)$/i.test(file.name)) return 'image';
    if (/\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(file.name)) return 'video';
    return '';
  }

  function draw(source, w, h) {
    if (!w || !h) return '';
    const scale = Math.min(1, THUMB / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * scale));
    c.height = Math.max(1, Math.round(h * scale));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; // 透明背景存成 JPEG 會變黑
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }
  function imageThumb(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(draw(img, img.naturalWidth, img.naturalHeight));
      img.onerror = reject;
      img.src = url;
    });
  }
  // 影片：擷取前面一格當截圖
  function videoThumb(url) {
    return new Promise((resolve, reject) => {
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'auto';
      v.onloadeddata = () => (v.currentTime = Math.min(0.5, (v.duration || 0) / 2));
      v.onseeked = () => resolve(draw(v, v.videoWidth, v.videoHeight));
      v.onerror = reject;
      v.src = url;
    });
  }
  // 瀏覽器讀不懂的格式（例如 HEIC、部分 MOV）就沒有縮圖，檔案照樣保存
  async function makeThumb(file, kind) {
    const url = URL.createObjectURL(file);
    try {
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000));
      return await Promise.race([kind === 'video' ? videoThumb(url) : imageThumb(url), timeout]);
    } catch {
      return '';
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // 回傳放進 entry.attachments 的 { id, kind }
  async function add(file) {
    const kind = kindOf(file);
    if (!kind) throw new Error('只能加入圖片或影片');
    if (!file.size) throw new Error('這個檔案是空的');
    const id = DN.uid();
    await putFile({ id, blob: file, uploadUrl: '', createdAt: Date.now() });
    await store.set('att:' + id, {
      id,
      kind,
      name: file.name || '',
      mime: file.type || '',
      size: file.size,
      thumb: await makeThumb(file, kind),
      status: 'waiting', // waiting → uploading → done；或 error
      progress: 0,
      createdAt: Date.now(),
    });
    return { id, kind };
  }

  // 還沒存成心得就移除
  async function discard(id) {
    await store.remove('att:' + id);
    await deleteFile(id);
  }

  // 清掉沒有心得、草稿在用的原檔（例如心得刪掉了）；剛加入的先不動
  async function cleanup() {
    const used = new Set((await store.getJournal()).flatMap((e) => e.attachments || []).map((x) => x.id));
    for (const x of (await store.get('popupDraft', {})).attachments || []) used.add(x.id);
    for (const id of await tx('readonly', (s) => s.getAllKeys())) {
      if (used.has(id)) continue;
      const f = await getFile(id);
      if (f && Date.now() - f.createdAt > 24 * 3600e3) await discard(id);
    }
  }

  globalThis.DNMedia = { kindOf, add, discard, getFile, patchFile, deleteFile, cleanup };
})();
