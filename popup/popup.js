(async () => {
  const { store } = DN;
  const $ = (s) => document.querySelector(s);
  // 同一份畫面有兩種顯示方式：點圖示跳出的小視窗，或固定在右側的側邊欄（manifest 的 side_panel 帶 ?view=side）
  const SIDE = new URLSearchParams(location.search).get('view') === 'side';
  document.documentElement.classList.toggle('side', SIDE);
  // 小視窗做完事就關掉；側邊欄要一直留著
  const done = () => {
    if (!SIDE) window.close();
  };
  const ALL = { origins: ['<all_urls>'] };

  let settings = await store.getSettings();
  let tab = null;
  let isWeb = false;
  let project = '';
  let review = null;
  // ---------- 開頁面 ----------
  document.querySelectorAll('[data-open]').forEach((a) =>
    a.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: chrome.runtime.getURL(a.dataset.open) });
      done();
    })
  );

  // 小視窗右上角：改在側邊欄打開（不用先去設定）
  const sideBtn = $('[data-act="open-side"]');
  if (SIDE || !chrome.sidePanel) sideBtn.hidden = true;
  sideBtn.addEventListener('click', () => {
    // 必須直接在點擊裡呼叫，不能先 await，否則 Chrome 會當成不是使用者操作
    chrome.sidePanel.open({ windowId: tab ? tab.windowId : chrome.windows.WINDOW_ID_CURRENT }).then(() => window.close());
  });

  // ---------- 同步狀態 ----------
  async function renderSync() {
    const st = await store.get('syncState', {});
    const s = $('.sync');
    if (!settings.github.token || !settings.github.repo) {
      $('.banner').hidden = false;
      s.textContent = '';
      return;
    }
    const journal = await store.getJournal();
    const reviews = Object.values(await store.getReviews());
    const pending = journal.filter((e) => e.dirty).length + reviews.filter((r) => r.dirty || r.snapshotDirty).length;
    if (st.lastError && pending) {
      s.textContent = '● 同步失敗';
      s.className = 'sync err';
      s.title = st.lastError;
    } else if (pending) {
      s.textContent = `● ${pending} 項待同步`;
      s.className = 'sync wait';
    } else {
      s.textContent = '● 已同步';
      s.className = 'sync ok';
      s.title = st.lastSyncAt ? '上次同步 ' + DN.formatDateTime(st.lastSyncAt) : '';
    }
  }
  renderSync();
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.syncState || ch.journal || ch.reviews) renderSync();
  });

  // ---------- 這一頁 ----------
  const ps = $('.page-status');
  async function renderPage() {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    settings = await store.getSettings();
    isWeb = !!tab && /^https?:|^file:/.test(tab.url || '');
    project = isWeb ? DN.detectProject(tab.url, settings.domainMap) : '';
    review = isWeb ? await store.findOpenReview(DN.pageKey(tab.url)) : null;

    $('.project').textContent = project;
    const btns = document.querySelectorAll('.page .btn');
    btns.forEach((b) => (b.disabled = false));
    if (!isWeb) {
      // 側邊欄不是點圖示打開的，沒有「目前分頁」的臨時權限，要「存取所有網站」才讀得到網址
      if (SIDE && tab && !tab.url && !(await chrome.permissions.contains(ALL))) {
        ps.innerHTML = '側邊欄要允許「存取所有網站」，才能讀取目前分頁並標註。<br><button class="btn" data-act="grant">允許</button>';
      } else {
        ps.textContent = '這個頁面無法標註（Chrome 內建頁面等）。';
      }
      btns.forEach((b) => (b.disabled = true));
    } else if (review) {
      const open = review.notes.filter((n) => n.status !== 'done').length;
      ps.innerHTML = `進行中的檢查：<b>${open}</b> 則待處理、${review.notes.length - open} 則完成${
        review.snapshot ? `<br>快照：${DN.formatDateTime(review.snapshot.takenAt)}` : '<br>尚未建立快照'
      }`;
    } else {
      ps.textContent = '這頁還沒有 note。按「標註此頁」開始圈選要調整的地方。';
    }
    if (!review || !review.notes.length) $('[data-act="copy"]').disabled = true;
    if (!review || !review.snapshot) $('[data-act="viewer"]').disabled = true;
    $('#attach').disabled = !isWeb;
    if (!isWeb) $('#attach').checked = false;
  }
  await renderPage();

  document.querySelector('.page').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'grant') {
      await chrome.permissions.request(ALL);
      return renderPage();
    }
    if (act === 'annotate' || act === 'snapshot') {
      const res = await chrome.runtime.sendMessage({ type: 'toggle-annotator', tab, action: act === 'snapshot' ? 'snapshot' : null });
      if (res && !res.ok) {
        ps.innerHTML = `<span class="msg">${res.error}</span>`;
        return;
      }
      done();
    }
    if (act === 'copy') {
      await DN.copyText(DN.reviewToMarkdown(review, { forClaude: true }));
      const label = b.innerHTML;
      b.textContent = '✓ 已複製';
      setTimeout(() => (SIDE ? (b.innerHTML = label) : window.close()), 1200);
    }
    if (act === 'viewer') {
      chrome.tabs.create({ url: chrome.runtime.getURL('viewer/viewer.html?id=' + review.id) });
      done();
    }
  });

  // ---------- 順手記住「這個網址算哪個專案」 ----------
  // 對照表的 key：github.io 用到 repo 那一層（同一個帳號底下有很多專案），其他用 host（含 port）
  function siteKey(url) {
    try {
      const u = new URL(url);
      if (u.hostname.endsWith('.github.io')) {
        const seg = u.pathname.split('/').filter(Boolean)[0];
        return seg ? `${u.host}/${seg}` : u.host;
      }
      return u.host;
    } catch {
      return '';
    }
  }
  // 自己的開發／部署網址才預設打勾；看文件、看別人網站時記心得，不要誤把那個網站歸到專案
  function isDevHost(url) {
    try {
      const h = new URL(url).hostname;
      return (
        h === 'localhost' ||
        h === '127.0.0.1' ||
        /\.(workers\.dev|pages\.dev|vercel\.app|netlify\.app|github\.io|web\.app|firebaseapp\.com|onrender\.com|fly\.dev|railway\.app)$/.test(h)
      );
    } catch {
      return false;
    }
  }
  let rememberTouched = false;
  function updateRemember() {
    const box = $('.remember');
    const value = projectInput.value.trim();
    const key = isWeb ? siteKey(tab.url) : '';
    const show = !!key && $('#attach').checked && !!value && value !== project && value !== DN.OVERALL_PROJECT;
    box.hidden = !show;
    if (!show) return;
    const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    box.querySelector('span').innerHTML = `以後 <code>${esc(key)}</code> 都算「${esc(value)}」`;
    if (!rememberTouched) $('#remember').checked = isDevHost(tab.url);
  }
  async function rememberProject(value) {
    const key = siteKey(tab.url);
    const s = await store.getSettings();
    const domainMap = s.domainMap.filter((m) => m.domain.replace(/\/$/, '') !== key);
    domainMap.push({ domain: key, project: value });
    await store.patchSettings({ domainMap });
    project = value;
    $('.project').textContent = value;
  }

  // ---------- 快速記心得 ----------
  const content = $('#content');
  const projectInput = $('#project');
  const typeSel = $('#type');
  const tagsInput = $('#tags');
  typeSel.innerHTML = DN.JOURNAL_TYPES.map((t) => `<option>${t}</option>`).join('');

  let attachTouched = false;
  $('#attach').addEventListener('change', () => {
    attachTouched = true;
    updateRemember();
  });
  $('#remember').addEventListener('change', () => (rememberTouched = true));

  const journal = await store.getJournal();
  const projects = [...new Set([DN.OVERALL_PROJECT, project, settings.lastProject, ...journal.map((e) => e.project)].filter(Boolean))];
  $('#projects').innerHTML = projects.map((p) => `<option value="${p.replace(/"/g, '&quot;')}">`).join('');

  const tick = () => ($('.now').textContent = DN.formatDateTime(Date.now()));
  tick();
  setInterval(tick, 15000);

  // ---------- 附件：貼上或拖曳圖片、影片 ----------
  let attachments = []; // [{ id, kind }]，存進 entry.attachments
  let adding = Promise.resolve(); // 還在讀檔、畫縮圖的
  const attMsg = (t) => {
    $('.att-msg').textContent = t;
    $('.att-msg').hidden = !t;
  };
  async function renderAtts() {
    const refs = attachments;
    const info = await store.getAttachments(refs);
    if (refs !== attachments) return; // 等待時又變了，讓新的那次畫
    const box = $('.atts');
    box.hidden = !refs.length;
    const { drive } = await store.getSettings();
    $('.att-hint').hidden = !refs.length || !!drive.email;
    box.replaceChildren(
      ...refs.map((ref) => {
        const a = info[ref.id] || {};
        const div = document.createElement('div');
        div.className = 'att ' + ref.kind;
        const pic = document.createElement('div');
        pic.className = 'pic';
        pic.title = a.name || '';
        if (a.thumb) pic.style.backgroundImage = `url("${a.thumb}")`;
        else if (ref.kind === 'image') pic.textContent = (a.name || '圖片').slice(-14);
        const x = document.createElement('button');
        x.type = 'button';
        x.textContent = '✕';
        x.setAttribute('aria-label', '移除 ' + (a.name || '附件'));
        x.onclick = async () => {
          attachments = attachments.filter((r) => r.id !== ref.id);
          renderAtts();
          await saveDraft();
          await DNMedia.discard(ref.id);
        };
        div.append(pic, x);
        return div;
      })
    );
  }
  function addFiles(files) {
    const list = [...files]; // 事件結束後 FileList 會被清空，先複製
    attMsg('');
    adding = adding.then(async () => {
      for (const f of list) {
        try {
          attachments = [...attachments, await DNMedia.add(f)];
          await saveDraft();
          await renderAtts();
        } catch (e) {
          attMsg(e.name === 'QuotaExceededError' ? '瀏覽器空間不足，放不下這個檔案' : e.message || '加入失敗');
        }
      }
    });
    return adding;
  }
  document.addEventListener('paste', (e) => {
    const { files, types } = e.clipboardData;
    if (!files.length) return;
    // Word、Excel 複製文字時也會附一張圖，這時候要的是文字
    if (types.includes('text/plain') && types.includes('text/html')) return;
    e.preventDefault();
    addFiles(files);
  });
  const dropBox = $('.drop');
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  document.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dropBox.hidden = false;
  });
  document.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) dropBox.hidden = true; // 真的離開面板才收起
  });
  document.addEventListener('drop', (e) => {
    dropBox.hidden = true;
    if (!hasFiles(e)) return;
    e.preventDefault(); // 不然 Chrome 會直接打開那個檔案
    addFiles(e.dataTransfer.files);
  });

  // 小視窗關掉也不會遺失正在寫的內容
  const draft = await store.get('popupDraft', null);
  projectInput.value = (draft && draft.project) || project || settings.lastProject || DN.OVERALL_PROJECT;
  if (draft) {
    content.value = draft.content || '';
    typeSel.value = draft.type || DN.JOURNAL_TYPES[0];
    tagsInput.value = draft.tags || '';
    $('#star').checked = !!draft.star;
    attachments = draft.attachments || [];
    renderAtts();
  }
  const saveDraft = () =>
    store.set('popupDraft', {
      content: content.value,
      project: projectInput.value,
      type: typeSel.value,
      tags: tagsInput.value,
      star: $('#star').checked,
      attachments,
      createdAt: (draft && draft.createdAt) || Date.now(),
    });
  [content, projectInput, typeSel, tagsInput, $('#star')].forEach((x) => x.addEventListener('input', saveDraft));
  projectInput.addEventListener('input', updateRemember);
  updateRemember();
  content.focus();

  async function save() {
    await adding; // 剛拖進來的檔案還在處理，等它一起存
    const text = content.value.trim();
    if (!text && !attachments.length) return content.focus();
    const files = attachments;
    attachments = []; // 先清空，避免連按兩下存成兩則
    const now = Date.now();
    const attach = $('#attach').checked && isWeb;
    const projectName = projectInput.value.trim() || DN.OVERALL_PROJECT;
    if (!$('.remember').hidden && $('#remember').checked) await rememberProject(projectName);
    await store.saveEntry({
      id: DN.uid(),
      createdAt: now,
      title: '',
      content: text,
      project: projectName,
      type: typeSel.value,
      tags: DN.parseTags(tagsInput.value),
      star: $('#star').checked,
      ...(files.length ? { attachments: files } : {}),
      url: attach ? tab.url : '',
      pageTitle: attach ? tab.title : '',
      source: 'popup',
    });
    await store.patchSettings({ lastProject: projectInput.value.trim() });
    await store.remove('popupDraft');
    attachTouched = false;
    rememberTouched = false;
    updateRemember();
    content.value = '';
    attMsg('');
    renderAtts();
    tagsInput.value = '';
    $('#star').checked = false;
    $('.saved').hidden = false;
    setTimeout(() => ($('.saved').hidden = true), 1800);
    content.focus();
  }
  $('#save').addEventListener('click', save);
  // Enter 換行；⌘+Enter（Windows 是 Ctrl+Enter）儲存，跟頁面標註的 note 一樣
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  if (!IS_MAC) {
    content.placeholder = content.placeholder.replace('⌘+Enter', 'Ctrl+Enter');
    $('#save').title = 'Ctrl+Enter';
  }
  content.addEventListener('keydown', (e) => {
    // 中文輸入法選字時的 Enter 不算
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      save();
    }
  });

  if (SIDE) {
    // 側邊欄會一直開著：切換分頁、換網址、note 有變動時重新整理
    let t = null;
    const refresh = () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const before = project;
        await renderPage();
        // 還沒開始寫的時候，專案跟著目前分頁換；寫到一半就不動
        if (!content.value.trim() && !attachments.length && project && projectInput.value === before) projectInput.value = project;
        if (isWeb && !$('#attach').checked && !attachTouched) $('#attach').checked = true;
        rememberTouched = false;
        updateRemember();
      }, 150);
    };
    chrome.tabs.onActivated.addListener(refresh);
    chrome.tabs.onUpdated.addListener((id, info) => {
      if (tab && id === tab.id && (info.url || info.status === 'complete')) refresh();
    });
    chrome.windows.onFocusChanged.addListener(refresh);
    chrome.storage.onChanged.addListener((ch) => {
      if (ch.reviews || ch.settings) refresh();
    });
    chrome.permissions.onAdded.addListener(refresh);
  }
})();
