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
      s.textContent = '同步失敗';
      s.className = 'sync err';
      s.title = st.lastError;
    } else if (pending) {
      s.textContent = `${pending} 項待同步`;
      s.className = 'sync wait';
    } else {
      s.textContent = '已同步';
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

    const btns = document.querySelectorAll('.acts button');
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
      const done = review.notes.length - open;
      ps.textContent = `${open} 則待處理${done ? `，${done} 則完成` : ''}・${review.snapshot ? '快照 ' + DN.formatDateTime(review.snapshot.takenAt).slice(5) : '還沒有快照'}`;
    } else {
      ps.textContent = '還沒有標註';
    }
    if (!review || !review.notes.length) $('[data-act="copy"]').disabled = true;
    if (!review || !review.snapshot) $('[data-act="viewer"]').disabled = true;
    $('#attach').disabled = !isWeb;
    if (!isWeb) $('#attach').checked = false;
    renderPageNotes();
  }
  // 側邊欄列出這一頁的標註，可以直接勾選完成；小視窗高度有限，只顯示數量
  function renderPageNotes() {
    const box = $('.page-notes');
    const notes = (SIDE && review && review.notes) || [];
    box.hidden = !notes.length;
    box.replaceChildren(
      ...notes.map((n) => {
        const li = document.createElement('li');
        const label = document.createElement('label');
        const check = document.createElement('input');
        const title = document.createElement('span');
        const cat = document.createElement('span');
        const done = n.status === 'done';
        li.className = done ? 'done' : '';
        check.type = 'checkbox';
        check.checked = done;
        title.className = 't';
        title.textContent = `${n.n}. ${(n.text || '（未填寫）').split('\n')[0]}`;
        cat.className = 'c';
        cat.textContent = n.category;
        const reviewId = review.id;
        check.addEventListener('change', async () => {
          await store.updateReview(reviewId, (r) => {
            const x = r && r.notes.find((y) => y.id === n.id);
            if (x) {
              x.status = check.checked ? 'done' : 'open';
              x.statusAt = Date.now();
            }
            return r;
          });
        });
        label.append(check, title, cat);
        li.append(label);
        return li;
      })
    );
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
      const label = b.querySelector('span');
      label.textContent = '已複製';
      setTimeout(() => (SIDE ? (label.textContent = '複製清單') : window.close()), 1200);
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
    const [value, second] = projectPick.value;
    const key = isWeb ? siteKey(tab.url) : '';
    const show = !!key && $('#attach').checked && !!value && !second && value !== project && value !== DN.OVERALL_PROJECT;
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
  }

  // ---------- 快速記心得 ----------
  const content = $('#content');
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
  const projectPick = DNProjects.create($('#project'), {
    options: () => [DN.OVERALL_PROJECT, project, settings.lastProject, ...journal.flatMap(DN.projectsOf)],
    onChange: () => {
      saveDraft();
      updateRemember();
    },
  });

  // ---------- 附件：貼上或拖曳圖片、影片 ----------
  const files = DNAttach.create({
    root: document,
    box: $('.atts'),
    msg: $('.att-msg'),
    onChange: async () => {
      renderAttHint();
      updateSave();
      await saveDraft();
    },
    onDrag: (on) => ($('.drop').hidden = !on),
  });
  // 選檔案的視窗會讓小視窗關掉，所以按鈕只放在側邊欄
  $('.att-pick').hidden = !SIDE;
  $('#pick').addEventListener('change', (e) => {
    files.addFiles(e.target.files);
    e.target.value = '';
  });
  // 還沒寫東西時，儲存是灰的
  const updateSave = () => ($('#save').disabled = !content.value.trim() && !files.refs.length);
  content.addEventListener('input', updateSave);
  async function renderAttHint() {
    const { drive } = await store.getSettings();
    $('.att-hint').hidden = !files.refs.length || !!drive.email;
  }

  // 小視窗關掉也不會遺失正在寫的內容
  const draft = await store.get('popupDraft', null);
  // 舊版的草稿只有 project
  const draftProjects = (draft && (draft.projects || (draft.project ? [draft.project] : null))) || [];
  projectPick.value = draftProjects.length ? draftProjects : [project || settings.lastProject || DN.OVERALL_PROJECT];
  if (draft) {
    content.value = draft.content || '';
    typeSel.value = draft.type || DN.JOURNAL_TYPES[0];
    tagsInput.value = draft.tags || '';
    $('#star').checked = !!draft.star;
    files.load(draft.attachments || [], []); // 草稿還沒存成心得，移除就直接刪
    renderAttHint();
  }
  const saveDraft = () =>
    store.set('popupDraft', {
      content: content.value,
      projects: projectPick.value,
      type: typeSel.value,
      tags: tagsInput.value,
      star: $('#star').checked,
      attachments: files.refs,
      createdAt: (draft && draft.createdAt) || Date.now(),
    });
  [content, typeSel, tagsInput, $('#star')].forEach((x) => x.addEventListener('input', saveDraft));
  updateRemember();
  updateSave();
  content.focus();

  // 右鍵「把選取的文字記到開發心得」：加到正在寫的內容後面，不蓋掉
  async function takeSelection() {
    // 小視窗和側邊欄可能同時開著，用鎖確保只有一邊拿到
    const picked = await navigator.locks.request('dn-selection', async () => {
      const x = await store.get('journalDraft', null);
      if (x) await store.remove('journalDraft');
      return x;
    });
    if (!picked || !picked.content) return;
    const before = content.value.trimEnd();
    content.value = `${before ? before + '\n\n' : ''}> ${picked.content.replace(/\n/g, '\n> ')}\n\n`;
    updateSave();
    await saveDraft();
    content.focus();
    content.setSelectionRange(content.value.length, content.value.length);
    content.scrollTop = content.scrollHeight;
  }
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.journalDraft && ch.journalDraft.newValue) takeSelection();
  });
  takeSelection();

  async function save() {
    await files.ready(); // 剛拖進來的檔案還在處理，等它一起存
    const text = content.value.trim();
    const refs = files.refs;
    if (!text && !refs.length) return content.focus();
    files.load([]); // 先清空，避免連按兩下存成兩則
    const now = Date.now();
    const attach = $('#attach').checked && isWeb;
    const { project: first, projects: shared } = DN.withProjects({}, projectPick.value);
    if (!$('.remember').hidden && $('#remember').checked) await rememberProject(first);
    await store.saveEntry({
      id: DN.uid(),
      createdAt: now,
      title: '',
      content: text,
      project: first,
      ...(shared ? { projects: shared } : {}),
      type: typeSel.value,
      tags: DN.parseTags(tagsInput.value),
      star: $('#star').checked,
      ...(refs.length ? { attachments: refs } : {}),
      url: attach ? tab.url : '',
      pageTitle: attach ? tab.title : '',
      source: 'popup',
    });
    await store.patchSettings({ lastProject: first });
    // 共同心得只算這一則，下一則回到單一專案
    projectPick.value = [shared && shared.includes(project) ? project : first];
    await store.remove('popupDraft');
    attachTouched = false;
    rememberTouched = false;
    updateRemember();
    content.value = '';
    renderAttHint();
    tagsInput.value = '';
    $('#star').checked = false;
    updateSave();
    $('.saved').textContent = '已記下';
    setTimeout(() => ($('.saved').textContent = ''), 1800);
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
        if (!content.value.trim() && !files.refs.length && project && projectPick.value.join('\n') === before) projectPick.value = [project];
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
