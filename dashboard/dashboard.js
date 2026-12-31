(async () => {
  const { store } = DN;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  const icon = (name) => `<svg class="i s" aria-hidden="true"><use href="../lib/icons.svg#${name}"/></svg>`;

  let toastTimer;
  function toast(msg) {
    const t = $('.toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function download(name, text, type = 'text/plain') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ---------------- 分頁 ----------------
  function showTab() {
    const name = (location.hash || '#journal').slice(1).split('?')[0];
    const tab = ['journal', 'reviews', 'settings'].includes(name) ? name : 'journal';
    document.querySelectorAll('.tab').forEach((t) => (t.hidden = t.id !== 'tab-' + tab));
    document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  }
  window.addEventListener('hashchange', showTab);
  showTab();

  // ---------------- 同步狀態 ----------------
  async function renderSync() {
    const st = await store.get('syncState', {});
    const s = await store.getSettings();
    const el = $('.sync');
    const journal = await store.getJournal();
    const reviews = Object.values(await store.getReviews());
    const deletes = await store.get('pendingDeletes', []);
    const pending = journal.filter((e) => e.dirty).length + reviews.filter((r) => r.dirty || r.snapshotDirty).length + deletes.length;
    let text, cls;
    if (!s.github.token || !s.github.repo) {
      text = '未設定 GitHub（只存在瀏覽器）';
      cls = '';
    } else if (st.running) {
      text = '同步中…';
      cls = 'wait';
    } else if (pending && st.lastError) {
      text = '同步失敗';
      cls = 'err';
    } else if (pending) {
      text = `${pending} 項待同步`;
      cls = 'wait';
    } else {
      text = '已同步' + (st.lastSyncAt ? ' ' + DN.formatDateTime(st.lastSyncAt).slice(5) : '');
      cls = 'ok';
    }
    el.textContent = text;
    el.className = 'sync ' + cls;
    el.title = st.lastError || '';
    const box = $('.sync-box');
    if (box) {
      box.innerHTML = `
        <div>狀態：${esc(text)}</div>
        ${st.lastSyncAt ? `<div>上次成功同步：${DN.formatDateTime(st.lastSyncAt)}</div>` : ''}
        ${pending && st.lastError ? `<div class="err">錯誤：${esc(st.lastError)}</div>` : ''}
        ${s.github.owner && s.github.repo ? `<div><a href="https://github.com/${esc(s.github.owner)}/${esc(s.github.repo)}" target="_blank">在 GitHub 上打開 repo ↗</a></div>` : ''}`;
    }
  }
  $('.sync-now').addEventListener('click', async () => {
    toast('同步中…');
    await chrome.runtime.sendMessage({ type: 'sync-now' });
    const st = await store.get('syncState', {});
    toast(st.lastError ? '同步失敗：' + st.lastError : '同步完成');
  });

  // =====================================================================
  // 開發心得
  // =====================================================================
  let journal = await store.getJournal();
  let editingId = null;

  // --- 附件（圖片、影片） ---
  let atts = await store.getAttachments(journal.flatMap((e) => e.attachments || []));
  function attsHtml(e) {
    return (e.attachments || [])
      .map((ref) => {
        const a = atts[ref.id];
        const what = ref.kind === 'video' ? '影片' : '圖片';
        if (!a) return `<div class="att"><div class="pic">找不到${what}</div></div>`;
        const pct = Math.round((a.progress || 0) * 100);
        const state =
          a.status === 'error'
            ? `<div class="att-state err" title="${esc(a.error)}">${esc(a.error)}</div><button class="btn small" data-retry="${esc(a.id)}">重試</button>`
            : a.status === 'uploading'
              ? `<div class="bar"><i style="width:${pct}%"></i></div><div class="att-state">上傳到 Drive ${pct}%</div>`
              : a.status === 'waiting'
                ? '<div class="att-state wait">等待上傳</div>'
                : '';
        return `<div class="att ${ref.kind}">
          <button class="pic" data-att="${esc(a.id)}" aria-label="${ref.kind === 'video' ? '在 Drive 開啟影片' : '放大圖片'}" title="${esc(a.name)}"
            style="${a.thumb ? `background-image:url('${esc(a.thumb)}')` : ''}">${a.thumb ? '' : `<span>${esc(a.name || what)}</span>`}</button>${state}</div>`;
      })
      .join('');
  }
  // 只更新縮圖那一塊，不重畫整個列表（上傳進度會一直變）
  function refreshAtts(ids) {
    for (const e of journal) {
      if (!(e.attachments || []).some((x) => ids.has(x.id))) continue;
      const box = document.querySelector(`.entry[data-id="${CSS.escape(e.id)}"] .atts`);
      if (box) box.innerHTML = attsHtml(e);
    }
  }
  const viewer = $('#att-view');
  let viewUrl = '';
  async function openAtt(id) {
    const a = atts[id];
    if (!a) return;
    if (a.kind === 'video') {
      if (a.link) window.open(a.link, '_blank', 'noopener');
      else toast('影片還沒上傳到 Drive，傳完就能打開');
      return;
    }
    const img = viewer.querySelector('img');
    const msg = viewer.querySelector('.att-view-msg');
    const link = viewer.querySelector('a');
    img.src = a.thumb || ''; // 先放縮圖，原圖到了再換
    img.alt = a.name || '圖片';
    link.hidden = !a.link;
    if (a.link) link.href = a.link;
    msg.textContent = '讀取原圖中…';
    viewer.dataset.id = id;
    viewer.showModal();
    try {
      const local = a.driveId ? null : await DNMedia.getFile(id);
      const blob = a.driveId ? await DNDrive.download(a.driveId) : local && local.blob;
      if (!viewer.open || viewer.dataset.id !== id) return;
      if (!blob) throw new Error('原檔不在這台電腦');
      viewUrl = URL.createObjectURL(blob);
      img.src = viewUrl;
      msg.textContent = '';
    } catch (e) {
      if (viewer.dataset.id === id) msg.textContent = '只能顯示縮圖：' + (e.message || e);
    }
  }
  viewer.addEventListener('click', (ev) => {
    if (ev.target === viewer || ev.target.closest('.att-view-close')) viewer.close();
  });
  viewer.addEventListener('close', () => {
    URL.revokeObjectURL(viewUrl);
    viewUrl = '';
    viewer.dataset.id = '';
  });
  $('#j-list').addEventListener('click', async (ev) => {
    const pic = ev.target.closest('[data-att]');
    if (pic) return openAtt(pic.dataset.att);
    const retry = ev.target.closest('[data-retry]');
    if (retry) {
      await store.patchAttachment(retry.dataset.retry, { status: 'waiting', error: '' });
      DN.requestSync();
    }
  });

  // 選單裡的專案：心得用過的，加上「AI 開發整體」
  const allProjects = () => [...new Set([DN.OVERALL_PROJECT, ...journal.flatMap(DN.projectsOf)])];

  const J = {
    content: $('#j-content'),
    title: $('#j-title'),
    time: $('#j-time'),
    projects: DNProjects.create($('#j-project'), { options: () => allProjects() }),
    type: $('#j-type'),
    tags: $('#j-tags'),
    url: $('#j-url'),
    star: $('#j-star'),
    challenge: $('#j-challenge'),
    action: $('#j-action'),
    result: $('#j-result'),
    learning: $('#j-learning'),
  };
  J.type.innerHTML = DN.JOURNAL_TYPES.map((t) => `<option>${esc(t)}</option>`).join('');

  const toLocalInput = (ts) => {
    const d = new Date(ts);
    return `${DN.formatDate(ts)}T${DN.pad(d.getHours())}:${DN.pad(d.getMinutes())}`;
  };

  // 編輯時的附件區：縮圖＋「加入圖片、影片」按鈕（也可以貼上、拖曳）
  const ATT_EDIT_HTML = `
    <div class="att-edit" hidden></div>
    <div class="att-msg hint err" role="alert" hidden></div>
    <div class="att-add"><button type="button" class="link">${icon('plus')}圖片、影片</button><span class="hint">也可以貼上或拖曳進來</span>
      <input type="file" accept="image/*,video/*" multiple hidden></div>`;
  function attachTo(root) {
    const files = DNAttach.create({
      root,
      box: root.querySelector('.att-edit'),
      msg: root.querySelector('.att-msg'),
      onDrag: (on) => root.classList.toggle('dropping', on),
    });
    const input = root.querySelector('.att-add input');
    root.querySelector('.att-add button').onclick = () => input.click();
    input.onchange = () => {
      files.addFiles(input.files);
      input.value = '';
    };
    return files;
  }
  $('#j-atts').innerHTML = ATT_EDIT_HTML;
  const editorFiles = attachTo($('.editor'));
  // 檔案沒對準就放開時，Chrome 會離開這一頁去打開檔案，寫到一半的內容會不見
  document.addEventListener('dragover', (ev) => DNAttach.hasFiles(ev) && ev.preventDefault());
  document.addEventListener('drop', (ev) => {
    if (!DNAttach.hasFiles(ev) || ev.defaultPrevented) return;
    ev.preventDefault();
    toast('請拖到左邊的「寫一則心得」，或先按某一則的「編輯」再拖進去');
  });

  async function resetEditor(prefill = {}) {
    const s = await store.getSettings();
    editingId = null;
    editorFiles.load([]);
    J.content.value = prefill.content || '';
    J.title.value = '';
    J.time.value = toLocalInput(prefill.createdAt || Date.now());
    J.projects.value = [prefill.project || s.lastProject || DN.OVERALL_PROJECT];
    J.type.value = DN.JOURNAL_TYPES[0];
    J.tags.value = '';
    J.url.value = prefill.url || '';
    J.star.checked = false;
    for (const k of ['challenge', 'action', 'result', 'learning']) J[k].value = '';
    $('#j-star-fields').open = false;
    $('.editor-title').textContent = '寫一則心得';
    $('.editor').classList.remove('editing');
    $('#j-cancel').hidden = true;
    J.content.dataset.pageTitle = prefill.pageTitle || '';
  }

  // original：這則已經存好的附件（e 可能帶著還沒儲存的修改）
  async function loadIntoEditor(e, original = e.attachments) {
    await editorFiles.cancel();
    editorFiles.load(e.attachments, original);
    editingId = e.id;
    J.content.value = e.content || '';
    J.title.value = e.title || '';
    J.time.value = toLocalInput(e.createdAt);
    J.projects.value = DN.projectsOf(e);
    J.type.value = e.type || DN.JOURNAL_TYPES[0];
    J.tags.value = (e.tags || []).join(' ');
    J.url.value = e.url || '';
    J.star.checked = !!e.star;
    for (const k of ['challenge', 'action', 'result', 'learning']) J[k].value = e[k] || '';
    $('#j-star-fields').open = !!(e.challenge || e.action || e.result || e.learning);
    $('.editor-title').textContent = '編輯心得';
    $('.editor').classList.add('editing');
    $('#j-cancel').hidden = false;
    J.content.dataset.pageTitle = e.pageTitle || '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    J.content.focus();
  }

  async function saveEditor() {
    await editorFiles.ready();
    const files = editorFiles.refs;
    const content = J.content.value.trim();
    const hasStar = ['challenge', 'action', 'result', 'learning'].some((k) => J[k].value.trim());
    const prev = journal.find((x) => x.id === editingId) || {};
    if (!content && !J.title.value.trim() && !hasStar && !files.length) return J.content.focus();
    const t = J.time.value ? new Date(J.time.value).getTime() : Date.now();
    const entry = {
      ...DN.withProjects(prev, J.projects.value),
      id: editingId || DN.uid(),
      createdAt: t,
      title: J.title.value.trim(),
      content,
      type: J.type.value,
      tags: DN.parseTags(J.tags.value),
      url: J.url.value.trim(),
      pageTitle: J.content.dataset.pageTitle || prev.pageTitle || '',
      star: J.star.checked,
      challenge: J.challenge.value.trim(),
      action: J.action.value.trim(),
      result: J.result.value.trim(),
      learning: J.learning.value.trim(),
      source: prev.source || 'dashboard',
      ...(files.length || prev.attachments ? { attachments: files } : {}),
    };
    await store.saveEntry(entry);
    await editorFiles.commit();
    await store.patchSettings({ lastProject: entry.project });
    toast(editingId ? '已更新' : '已儲存');
    await resetEditor();
  }

  $('#j-save').addEventListener('click', saveEditor);
  $('#j-cancel').addEventListener('click', async () => {
    await editorFiles.cancel();
    resetEditor();
  });
  $('.editor').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      saveEditor();
    }
  });

  // --- 篩選 ---
  let onlyProject = ''; // 目前選的專案分頁，空的是全部
  const F = { q: $('#f-q'), type: $('#f-type'), tag: $('#f-tag'), star: $('#f-star') };
  function fillFilterOptions() {
    const keep = { type: F.type.value, tag: F.tag.value };
    const tags = DN.tagStats(journal).map(([t]) => t);
    F.type.innerHTML = `<option value="">全部類型</option>` + DN.JOURNAL_TYPES.map((t) => `<option>${esc(t)}</option>`).join('');
    F.tag.innerHTML = `<option value="">全部標籤</option>` + tags.map((t) => `<option>${esc(t)}</option>`).join('');
    for (const k of Object.keys(keep)) F[k].value = keep[k];
    renderProjectTabs();
  }

  // 專案分頁：心得多的排前面，直接列 5 個，其他放「更多」
  const MAX_TABS = 5;
  function renderProjectTabs() {
    const count = new Map();
    for (const e of journal) for (const p of DN.projectsOf(e)) count.set(p, (count.get(p) || 0) + 1);
    if (!count.has(onlyProject)) onlyProject = '';
    const names = [...count.keys()].sort((a, b) => count.get(b) - count.get(a) || a.localeCompare(b, 'zh-Hant'));
    let shown = names.slice(0, MAX_TABS);
    if (onlyProject && !shown.includes(onlyProject)) shown = [...shown.slice(0, MAX_TABS - 1), onlyProject];
    const more = names.filter((n) => !shown.includes(n));
    const tab = (value, label, n) =>
      `<button data-project="${esc(value)}" aria-pressed="${value === onlyProject}"><span>${esc(label)}</span><small>${n}</small></button>`;
    const box = $('.proj-tabs');
    const hadFocus = box.contains(document.activeElement);
    box.innerHTML =
      tab('', '全部', journal.length) +
      shown.map((n) => tab(n, n, count.get(n))).join('') +
      (more.length
        ? `<select aria-label="更多專案"><option value="">更多</option>${more.map((n) => `<option value="${esc(n)}">${esc(n)}（${count.get(n)}）</option>`).join('')}</select>`
        : '');
    if (hadFocus) box.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
  }
  function showProject(name) {
    if (inlineId) return toast('先儲存或取消正在編輯的那則');
    onlyProject = name;
    renderJournal();
  }
  $('.proj-tabs').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-project]');
    if (b) showProject(b.dataset.project);
  });
  $('.proj-tabs').addEventListener('change', (ev) => {
    showProject(ev.target.value);
    if (inlineId) ev.target.value = '';
  });

  function filtered() {
    const q = F.q.value.trim().toLowerCase();
    return journal
      .filter((e) => !onlyProject || DN.projectsOf(e).includes(onlyProject))
      .filter((e) => !F.type.value || e.type === F.type.value)
      .filter((e) => !F.tag.value || (e.tags || []).includes(F.tag.value))
      .filter((e) => !F.star.checked || e.star)
      .filter((e) => !q || JSON.stringify([e.title, e.content, e.challenge, e.action, e.result, e.learning, e.tags, DN.projectsOf(e)]).toLowerCase().includes(q))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  // --- 在列表卡片上直接編輯 ---
  let inlineId = null; // 正在卡片上編輯的那則
  let inlineDirty = () => false;
  let journalStale = false;

  function closeInline() {
    inlineId = null;
    inlineDirty = () => false;
    journalStale = false;
    renderJournal();
  }

  function openInline(div, e) {
    if (inlineId && inlineId !== e.id) {
      const other = document.querySelector(`.entry[data-id="${CSS.escape(inlineId)}"]`);
      if (inlineDirty()) {
        toast('先儲存或取消正在編輯的那則');
        other && other.querySelector('textarea').focus();
        return;
      }
      closeInline();
      div = document.querySelector(`.entry[data-id="${CSS.escape(e.id)}"]`);
      if (!div) return;
    }
    inlineId = e.id;
    div.classList.add('inline-editing');
    div.innerHTML = `<div class="ie">
      <div class="entry-head">
        <span>${DN.formatDateTime(e.createdAt).slice(11)}</span>
        <span class="hint">編輯中</span>
      </div>
      ${e.title ? `<input class="ie-title" placeholder="標題（選填）" value="${esc(e.title)}">` : ''}
      <textarea class="ie-content" placeholder="內容">${esc(e.content || '')}</textarea>
      ${ATT_EDIT_HTML}
      <div class="ie-fields">
        <div class="ie-project"></div>
        <select class="ie-type">${DN.JOURNAL_TYPES.map((t) => `<option${t === e.type ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
        <input class="ie-tags" placeholder="標籤（空白或逗號分隔）" value="${esc((e.tags || []).join(' '))}">
      </div>
      <div class="entry-foot">
        <label class="star"><input type="checkbox" class="ie-star"${e.star ? ' checked' : ''}>${icon('star')}履歷亮點</label>
        <button class="link" data-a="more" title="標題、時間、相關網址、履歷素材">更多欄位…</button>
        <span class="grow"></span>
        <button class="btn small" data-a="cancel" title="Esc">取消</button>
        <button class="btn small primary" data-a="save" title="Ctrl/⌘+Enter">儲存</button>
      </div></div>`;
    const q = (sel) => div.querySelector(sel);
    // 編輯區每次都包一層新的，避免同一張卡片重複編輯時掛上兩份貼上、拖曳
    const files = attachTo(div.firstElementChild);
    files.load(e.attachments);
    const projects = DNProjects.create(q('.ie-project'), { value: DN.projectsOf(e), options: allProjects });
    const ta = q('.ie-content');
    const fit = () => {
      ta.style.height = 'auto';
      ta.style.height = Math.max(ta.scrollHeight + 2, 90) + 'px';
    };
    fit();
    ta.addEventListener('input', fit);
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);

    const read = () => ({
      ...DN.withProjects(e, projects.value),
      title: q('.ie-title') ? q('.ie-title').value.trim() : e.title || '',
      content: ta.value.trim(),
      type: q('.ie-type').value,
      tags: DN.parseTags(q('.ie-tags').value),
      star: q('.ie-star').checked,
      attachments: files.refs.length || e.attachments ? files.refs : undefined,
    });
    const snapshot = JSON.stringify(read());
    inlineDirty = () => JSON.stringify(read()) !== snapshot;

    const cancel = async () => {
      if (inlineDirty() && !confirm('放棄這次修改？')) return;
      await files.cancel();
      closeInline();
    };
    const save = async () => {
      await files.ready();
      const next = read();
      const hasStar = ['challenge', 'action', 'result', 'learning'].some((k) => (e[k] || '').trim());
      if (!next.content && !next.title && !hasStar && !files.refs.length) return ta.focus();
      if (inlineDirty()) {
        await store.saveEntry(next);
        await files.commit();
        await store.patchSettings({ lastProject: next.project });
        toast('已更新');
      }
      closeInline();
    };
    q('[data-a=save]').onclick = save;
    q('[data-a=cancel]').onclick = cancel;
    q('[data-a=more]').onclick = async () => {
      await files.ready();
      // 帶著目前改到一半的內容，到左邊完整的編輯框
      const cur = read();
      closeInline();
      loadIntoEditor(cur, e.attachments || []);
    };
    div.addEventListener('keydown', (ev) => {
      if (ev.isComposing || ev.keyCode === 229) return; // 中文輸入法選字中
      if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
        ev.preventDefault();
        save();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        cancel();
      }
    });
  }

  // --- 連接相關心得：卡片左邊的連接點，拖曳（或點一下再點另一則）連在一起 ---
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let linkFrom = null; // 連線起點的心得 id
  const byId = (id) => journal.find((x) => x.id === id);
  const cardOf = (id) => document.querySelector(`#j-list .entry[data-id="${CSS.escape(id)}"]`);
  // 連接點中心在列表裡的位置
  const dotPos = (card) => {
    const dot = card.querySelector('.link-dot');
    return dot && { x: card.offsetLeft + dot.offsetLeft + dot.offsetWidth / 2, y: card.offsetTop + dot.offsetTop + dot.offsetHeight / 2 };
  };

  function linkBanner(text) {
    let b = $('.link-banner');
    if (!text) return b && b.remove();
    if (!b) {
      b = document.createElement('div');
      b.className = 'link-banner';
      b.innerHTML = '<span></span><button type="button">取消</button>';
      b.querySelector('button').onclick = () => endLink();
      document.body.appendChild(b);
    }
    b.querySelector('span').textContent = text;
  }
  function startLink(id) {
    if (inlineId) return toast('先儲存或取消正在編輯的那則');
    linkFrom = id;
    document.body.classList.add('linking');
    const c = cardOf(id);
    c && c.classList.add('link-src');
    linkBanner('選要連到哪一則：點另一則心得，或按 Esc 取消');
    queueDraw();
  }
  function endLink() {
    linkFrom = null;
    document.body.classList.remove('linking');
    document.querySelectorAll('.entry.link-src').forEach((c) => c.classList.remove('link-src'));
    const t = $('#j-list svg.links-temp');
    t && t.remove();
    linkBanner('');
    queueDraw();
  }
  async function finishLink(targetId) {
    const from = linkFrom;
    endLink();
    if (!from || from === targetId) return;
    const a = byId(from);
    if (a && (a.related || []).includes(targetId)) return toast('這兩則已經連在一起了');
    await store.linkEntries(from, targetId);
    toast('已連在一起');
  }
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && linkFrom) endLink();
  });

  // 「顯示連線」開關：關掉時，連線、連接點和左邊的空位都收起來
  const linesToggle = $('#f-lines');
  let showLines = localStorage.getItem('dn.showLines') !== '0';
  linesToggle.checked = showLines;
  linesToggle.addEventListener('change', () => {
    showLines = linesToggle.checked;
    localStorage.setItem('dn.showLines', showLines ? '1' : '0');
    if (linkFrom) endLink();
    selLine = null;
    $('#j-list').classList.toggle('no-lines', !showLines);
    queueDraw();
  });
  $('#j-list').classList.toggle('no-lines', !showLines);

  // 點一下連線可以選取，再按 Delete 或旁邊的「刪除」拿掉
  let selLine = null; // 'a|b'
  async function deleteSelLine() {
    if (!selLine) return;
    const [a, b] = selLine.split('|');
    selLine = null;
    await store.unlinkEntries(a, b);
    queueDraw();
    toast('已刪除連線');
  }

  const bend = (y1, y2) => Math.min(28, 9 + Math.abs(y2 - y1) / 9); // 距離越遠彎越多，但不超出左邊的空間
  function linkPath(x, y1, y2) {
    const g = bend(y1, y2);
    return `M ${x} ${y1} C ${x - g} ${y1}, ${x - g} ${y2}, ${x} ${y2}`;
  }
  // 在列表左側畫出所有連線
  function drawLinks() {
    const box = $('#j-list');
    let svg = box.querySelector('svg.links');
    if (!svg) {
      svg = document.createElementNS(SVG_NS, 'svg');
      svg.classList.add('links');
      box.prepend(svg);
    }
    svg.innerHTML = '';
    const hover = linkFrom || box.dataset.hover || '';
    const dim = !!hover && ((byId(hover) || {}).related || []).length > 0; // 看某一則的連線時，其他的變淡
    let selMid = null;
    for (const card of showLines ? box.querySelectorAll('.entry[data-id]') : []) {
      const e = byId(card.dataset.id);
      if (!e) continue;
      for (const rid of e.related || []) {
        if (rid < e.id) continue; // 每對只畫一次
        const other = cardOf(rid);
        if (!other) continue; // 被篩選掉了
        const key = e.id + '|' + rid;
        const on = hover && (hover === e.id || hover === rid);
        const sel = selLine === key;
        const p1 = dotPos(card);
        const p2 = dotPos(other);
        if (!p1 || !p2) continue; // 正在編輯的那則沒有連接點
        const { x, y: y1 } = p1;
        const y2 = p2.y;
        const d = linkPath(x, y1, y2);
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', d);
        if (sel) path.classList.add('sel');
        else if (on) path.classList.add('hl');
        else if (dim) path.classList.add('dim');
        // 透明的粗線，比較好點到
        const hit = document.createElementNS(SVG_NS, 'path');
        hit.setAttribute('d', d);
        hit.classList.add('hit');
        hit.addEventListener('click', () => {
          selLine = key;
          queueDraw();
        });
        svg.append(hit, path); // 粗線在前面，滑過去時用 CSS 讓後面的線變粗
        if (sel) selMid = { x: x - 0.75 * bend(y1, y2), y: (y1 + y2) / 2 };
      }
    }
    let del = box.querySelector('.link-del');
    if (!selMid) {
      if (selLine) selLine = null; // 那條線已經不在了
      if (del) del.remove();
      return;
    }
    if (!del) {
      del = document.createElement('button');
      del.type = 'button';
      del.className = 'link-del';
      del.textContent = '刪除';
      del.setAttribute('aria-label', '刪除這條連線');
      del.onclick = deleteSelLine;
      del.addEventListener('keydown', (ev) => {
        if (ev.key === 'Delete' || ev.key === 'Backspace') {
          ev.preventDefault();
          deleteSelLine();
        } else if (ev.key === 'Escape') {
          selLine = null;
          queueDraw();
        }
      });
      del.addEventListener('blur', () => {
        setTimeout(() => {
          if (document.activeElement !== del && selLine) {
            selLine = null;
            queueDraw();
          }
        }, 0);
      });
      box.appendChild(del);
      del.focus({ preventScroll: true });
    }
    del.style.left = selMid.x + 'px';
    del.style.top = selMid.y + 'px';
  }
  let drawQueued = false;
  const queueDraw = () => {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      drawLinks();
    });
  };
  new ResizeObserver(queueDraw).observe($('#j-list'));

  // 拖曳連接點：畫一條跟著滑鼠的虛線，放開在哪張卡片上就連到那則
  function bindLinkDot(dot, e) {
    dot.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      if (linkFrom === e.id) return endLink(); // 再點一次＝取消
      if (linkFrom) return finishLink(e.id); // 點別則的連接點也算選它
      selLine = null;
      startLink(e.id);
      if (!linkFrom) return;
      const box = $('#j-list');
      const card = cardOf(e.id);
      const { x: sx, y: sy } = dotPos(card);
      const start = { x: ev.clientX, y: ev.clientY };
      let moved = false;
      const temp = document.createElementNS(SVG_NS, 'svg');
      temp.classList.add('links-temp');
      const path = document.createElementNS(SVG_NS, 'path');
      temp.appendChild(path);
      box.appendChild(temp);
      const move = (mv) => {
        if (Math.hypot(mv.clientX - start.x, mv.clientY - start.y) > 5) moved = true;
        const r = box.getBoundingClientRect();
        const px = mv.clientX - r.left;
        const py = mv.clientY - r.top;
        path.setAttribute('d', `M ${sx} ${sy} C ${sx - 30} ${sy}, ${px - 30} ${py}, ${px} ${py}`);
        document.querySelectorAll('.entry.link-target').forEach((c) => c.classList.remove('link-target'));
        const over = document.elementFromPoint(mv.clientX, mv.clientY);
        const t = over && over.closest('#j-list .entry');
        if (t && t.dataset.id !== e.id) t.classList.add('link-target');
      };
      const up = (u) => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        document.querySelectorAll('.entry.link-target').forEach((c) => c.classList.remove('link-target'));
        temp.remove();
        if (u.type === 'pointercancel') return endLink();
        if (!moved) return; // 只是點一下：留在「選另一則」模式
        const over = document.elementFromPoint(u.clientX, u.clientY);
        const t = over && over.closest('#j-list .entry');
        if (t && t.dataset.id !== e.id) finishLink(t.dataset.id);
        else endLink();
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
    });
    // 鍵盤：Enter 選起點，再到另一則的連接點按 Enter
    dot.addEventListener('click', (ev) => {
      if (ev.detail) return;
      if (linkFrom === e.id) endLink();
      else if (linkFrom) finishLink(e.id);
      else startLink(e.id);
    });
  }

  // --- 列表的欄位：拖曳換順序、點「專案」「類型」排序 ---
  const COLS = {
    time: { name: '時間', width: '48px' },
    body: { name: '心得', width: 'minmax(0, 1fr)' },
    projects: { name: '專案', width: '160px', sort: true },
    type: { name: '類型', width: '100px', sort: true },
  };
  const DEFAULT_COLS = Object.keys(COLS);
  let cols = DEFAULT_COLS;
  try {
    const saved = JSON.parse(localStorage.getItem('dn.cols'));
    if (Array.isArray(saved) && [...saved].sort().join() === [...DEFAULT_COLS].sort().join()) cols = saved;
  } catch {
    /* 存壞了就用預設順序 */
  }
  let sort = null; // { col, dir }；不記住，下次打開回到時間順序
  const focusHead = (col) => {
    const h = $(`.list-head [data-col="${col}"]`);
    if (h) h.focus({ preventScroll: true });
  };
  function setCols(next, focus) {
    if (inlineId) return toast('先儲存或取消正在編輯的那則');
    cols = next;
    localStorage.setItem('dn.cols', JSON.stringify(cols));
    renderJournal();
    if (focus) focusHead(focus);
  }
  function sortBy(col) {
    if (inlineId) return toast('先儲存或取消正在編輯的那則');
    sort = !sort || sort.col !== col ? { col, dir: 1 } : sort.dir === 1 ? { col, dir: -1 } : null;
    selLine = null;
    renderJournal();
    focusHead(col);
  }
  $('#j-reset-cols').addEventListener('click', () => setCols(DEFAULT_COLS));

  function listHead() {
    const head = document.createElement('div');
    head.className = 'list-head';
    head.innerHTML =
      cols
        .map((c) => {
          const on = sort && sort.col === c;
          const how = !COLS[c].sort ? '' : on ? (sort.dir === 1 ? '，已排序，再按一下反過來' : '，已反向排序，再按一下恢復時間順序') : '，按一下排序';
          return `<button data-col="${c}" class="${on ? 'sorted' + (sort.dir < 0 ? ' down' : '') : ''}" aria-label="${COLS[c].name}${how}，左右鍵移動欄位"><span>${COLS[c].name}${COLS[c].sort ? icon('up') : ''}</span>${icon('grip')}</button>`;
        })
        .join('') + '<span></span><span></span>';
    const heads = [...head.querySelectorAll('button')];
    heads.forEach((h, i) => {
      const col = h.dataset.col;
      let dragged = false;
      if (COLS[col].sort) h.addEventListener('click', (ev) => (!dragged || !ev.detail) && sortBy(col));
      h.addEventListener('keydown', (ev) => {
        const j = i + (ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0);
        if (j === i || j < 0 || j >= cols.length) return;
        ev.preventDefault();
        const next = [...cols];
        [next[i], next[j]] = [next[j], next[i]];
        setCols(next, col);
      });
      h.addEventListener('pointerdown', (ev) => {
        if (ev.button) return;
        dragged = false;
        let to = i;
        const line = document.createElement('div');
        line.className = 'drop-line';
        h.setPointerCapture(ev.pointerId);
        const move = (mv) => {
          if (!dragged && Math.abs(mv.clientX - ev.clientX) < 5) return;
          dragged = true;
          h.classList.add('moving');
          const rects = heads.map((x) => x.getBoundingClientRect());
          to = rects.filter((r) => mv.clientX > r.left + r.width / 2).length;
          if (to === i || to === i + 1) return line.remove(); // 放回原位
          const x = to < rects.length ? rects[to].left - 1 : rects[to - 1].right + 7;
          line.style.left = x - $('#j-list').getBoundingClientRect().left + 'px';
          $('#j-list').appendChild(line);
        };
        const end = (u) => {
          h.removeEventListener('pointermove', move);
          h.removeEventListener('pointerup', end);
          h.removeEventListener('pointercancel', end);
          h.classList.remove('moving');
          line.remove();
          if (u.type === 'pointercancel' || !dragged || to === i || to === i + 1) return;
          const next = cols.filter((c) => c !== col);
          next.splice(to > i ? to - 1 : to, 0, col);
          setCols(next, col);
        };
        h.addEventListener('pointermove', move);
        h.addEventListener('pointerup', end);
        h.addEventListener('pointercancel', end);
      });
    });
    return head;
  }

  // 今年的只寫月日，其他年份才加上年
  function dayTitle(ts) {
    const d = new Date(ts);
    const year = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()} 年 `;
    return `${year}${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  }
  // 依專案、類型排序時沒有日期分組，時間欄要帶日期
  function rowTime(ts) {
    const time = DN.formatDateTime(ts).slice(11);
    if (!sort) return time;
    const d = new Date(ts);
    const year = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}/`;
    return `${year}${d.getMonth() + 1}/${d.getDate()} ${time}`;
  }
  const openIds = new Set(); // 展開的心得，重畫後保持展開

  function renderJournal() {
    if (inlineId) {
      // 有卡片正在編輯：先不重畫，關掉編輯時再一起更新
      journalStale = true;
      return;
    }
    fillFilterOptions();
    const list = DN.sortEntries(filtered(), sort);
    const projects = new Set(journal.flatMap(DN.projectsOf)).size;
    $('.stats').textContent = `顯示 ${list.length} / 共 ${journal.length} 則・${projects} 個專案`;
    const box = $('#j-list');
    $('#j-reset-cols').hidden = !list.length || cols.join() === DEFAULT_COLS.join();
    if (!list.length) {
      box.innerHTML = `<div class="empty">${journal.length ? '沒有符合的心得' : '還沒有心得。左邊寫第一則，或在任何網頁按 Alt+Shift+J 快速記錄。'}</div>`;
      return;
    }
    box.innerHTML = '';
    box.style.setProperty('--cols', cols.map((c) => (c === 'time' && sort ? '92px' : COLS[c].width)).join(' '));
    box.appendChild(listHead());
    let lastDay = '';
    for (const e of list) {
      const day = DN.formatDate(e.createdAt);
      if (!sort && day !== lastDay) {
        box.insertAdjacentHTML('beforeend', `<h2 class="group-title">${dayTitle(e.createdAt)}</h2>`);
        lastDay = day;
      }
      const star = [
        ['遇到的問題', e.challenge],
        ['怎麼做的', e.action],
        ['結果', e.result],
        ['學到的事', e.learning],
      ].filter(([, v]) => v);
      const dotCls = e.dirty ? 'wait' : e.syncedPath ? '' : 'local';
      const dotText = e.dirty ? '待同步' : e.syncedPath ? '已同步' : '只在瀏覽器';
      const rel = (e.related || []).map(byId).filter(Boolean);
      const div = document.createElement('div');
      div.className = 'entry' + (rel.length ? ' has-links' : '') + (openIds.has(e.id) ? ' expanded' : '');
      div.dataset.id = e.id;
      const pics = (e.attachments || []).length;
      // 收合時只露出標題（沒有標題就是內文開頭），點一下展開
      const cells = {
        time: `<time>${rowTime(e.createdAt)}</time>`,
        body: `<div class="sum${e.title ? ' titled' : ''}" role="button" tabindex="0" aria-expanded="${openIds.has(e.id)}"><div class="text">${esc(e.title || e.content || DN.entryTitle(e))}</div>${pics ? `<span class="pics" title="${pics} 個圖片、影片">${icon('image')}${pics > 1 ? pics : ''}</span>` : ''}</div>`,
        projects: `<div class="tags">${DN.projectsOf(e).map((p) => `<button data-project="${esc(p)}" title="只看「${esc(p)}」">${esc(p)}</button>`).join('')}</div>`,
        type: `<span class="type">${esc(e.type || '心得')}</span>`,
      };
      div.innerHTML = `
        <button class="link-dot" aria-label="連接相關心得：${esc(DN.entryTitle(e).slice(0, 20))}" title="拖曳到另一則心得（或點一下再點那則），把相關的心得連在一起"></button>
        ${cols.map((c) => cells[c]).join('')}
        <button class="star-btn${e.star ? ' on' : ''}" data-a="star" aria-pressed="${!!e.star}" aria-label="履歷亮點" title="${e.star ? '取消亮點' : '設為履歷亮點'}">${icon('star')}</button>
        <button class="link" data-a="edit">編輯</button>
        <div class="detail">
        ${e.title && e.content ? `<div class="body">${esc(e.content)}</div>` : ''}
        ${e.attachments && e.attachments.length ? `<div class="atts">${attsHtml(e)}</div>` : ''}
        ${star.length ? `<div class="star-fields">${star.map(([k, v]) => `<div><b>${k}：</b>${esc(v)}</div>`).join('')}</div>` : ''}
        ${(e.tags || []).length ? `<div class="entry-meta">${e.tags.map((t) => `<span>#${esc(t)}</span>`).join('')}</div>` : ''}
        ${
          rel.length
            ? `<div class="related">${rel
                .map(
                  (r) =>
                    `<span class="rel-chip" data-id="${esc(r.id)}"><a href="#" data-a="goto" title="跳到這則">相關：${esc(DN.entryTitle(r).slice(0, 28))}</a><button data-a="unlink" title="取消連結" aria-label="取消連結">${icon('x')}</button></span>`
                )
                .join('')}</div>`
            : ''
        }
        <div class="entry-foot">
          <span class="state" title="${esc(e.syncedPath || '')}"><span class="dot ${dotCls}"></span>${dotText}</span>
          ${e.url ? `<a href="${esc(e.url)}" target="_blank" title="${esc(e.url)}">${esc(e.pageTitle || e.url)}</a>` : ''}
          <span class="grow"></span>
          <button class="link quiet danger" data-a="delete">刪除</button>
        </div>
        </div>`;
      const sum = div.querySelector('.sum');
      const toggle = () => {
        const on = div.classList.toggle('expanded');
        if (on) openIds.add(e.id);
        else openIds.delete(e.id);
        sum.setAttribute('aria-expanded', String(on));
        queueDraw();
      };
      sum.onclick = (ev) => {
        // 選取文字、雙擊編輯時不要收合
        if (ev.detail > 1 || !getSelection().isCollapsed) return;
        toggle();
      };
      sum.onkeydown = (ev) => {
        if (ev.target !== sum || (ev.key !== 'Enter' && ev.key !== ' ')) return;
        ev.preventDefault();
        if (linkFrom && linkFrom !== e.id) finishLink(e.id);
        else toggle();
      };
      div.querySelectorAll('.tags [data-project]').forEach((b) => (b.onclick = () => showProject(b.dataset.project)));
      div.querySelector('[data-a=star]').onclick = () => store.saveEntry({ ...byId(e.id), star: !e.star });
      bindLinkDot(div.querySelector('.link-dot'), e);
      // 選連線目標時，點整張卡片就好（不觸發卡片上的按鈕）
      div.addEventListener(
        'click',
        (ev) => {
          if (!linkFrom || linkFrom === e.id || ev.target.closest('.link-dot')) return;
          ev.preventDefault();
          ev.stopPropagation();
          finishLink(e.id);
        },
        true
      );
      div.addEventListener('mouseenter', () => {
        $('#j-list').dataset.hover = e.id;
        queueDraw();
      });
      div.addEventListener('mouseleave', () => {
        delete $('#j-list').dataset.hover;
        queueDraw();
      });
      div.querySelectorAll('.rel-chip').forEach((chip) => {
        const rid = chip.dataset.id;
        chip.querySelector('[data-a=goto]').onclick = (ev) => {
          ev.preventDefault();
          let t = cardOf(rid);
          if (!t && onlyProject && !inlineId) {
            showProject(''); // 在別的專案：切回全部再跳過去
            t = cardOf(rid);
          }
          if (!t) return toast('那則被目前的篩選條件藏起來了');
          t.scrollIntoView({ behavior: 'smooth', block: 'center' });
          t.classList.remove('flash');
          void t.offsetWidth;
          t.classList.add('flash');
        };
        chip.querySelector('[data-a=unlink]').onclick = async () => {
          await store.unlinkEntries(e.id, rid);
          toast('已取消連結');
        };
      });
      div.querySelector('[data-a=edit]').onclick = () => openInline(div, e);
      // 雙擊內文也可以直接改
      div.querySelectorAll('.sum, .body').forEach((x) => x.addEventListener('dblclick', () => openInline(div, e)));
      div.querySelector('[data-a=delete]').onclick = async () => {
        const extra =
          ((e.related || []).length ? '，和其他心得的連結也會取消' : '') +
          ((e.attachments || []).length ? '，圖片和影片會移到 Drive 垃圾桶' : '');
        if (!confirm(`刪除這則心得？（GitHub 上的檔案也會一起刪除${extra}）`)) return;
        await store.deleteEntry(e.id);
        if (editingId === e.id) resetEditor();
      };
      box.appendChild(div);
    }
    if (linkFrom) {
      const c = cardOf(linkFrom);
      if (c && showLines) c.classList.add('link-src');
      else endLink();
    }
    queueDraw();
  }
  Object.values(F).forEach((x) => x.addEventListener('input', renderJournal));

  document.querySelectorAll('[data-export]').forEach((b) =>
    b.addEventListener('click', async () => {
      const list = filtered();
      if (!list.length) return toast('目前沒有心得可以匯出');
      const kind = b.dataset.export;
      if (kind === 'md') {
        const md = list
          .sort((a, b) => a.createdAt - b.createdAt)
          .map((e) => DN.entryToMarkdown(e, journal, atts))
          .join('\n\n---\n\n');
        download(`開發心得-${DN.stamp(Date.now())}.md`, md, 'text/markdown');
        return;
      }
      const ok = await DN.copyText(DN.journalToClaudePrompt(list, kind, atts));
      toast(ok ? `已複製 ${list.length} 則，貼到 Claude 就可以` : '複製失敗');
    })
  );

  // 右鍵選單帶過來的草稿
  const draft = await store.get('journalDraft', null);
  if (draft) {
    await store.remove('journalDraft');
    await resetEditor({ ...draft, content: draft.content ? `> ${draft.content.replace(/\n/g, '\n> ')}\n\n` : '' });
    location.hash = '#journal';
    J.content.focus();
    J.content.setSelectionRange(J.content.value.length, J.content.value.length);
  } else {
    await resetEditor();
  }

  // =====================================================================
  // 頁面檢查
  // =====================================================================
  let reviews = await store.getReviews();
  const R = { status: $('#r-status'), project: $('#r-project') };
  Object.values(R).forEach((x) => x.addEventListener('input', renderReviews));

  async function renderReviews() {
    const all = Object.values(reviews).sort((a, b) => b.updatedAt - a.updatedAt);
    const keep = R.project.value;
    const projects = [...new Set(all.map((r) => r.project || '未分類'))].sort();
    R.project.innerHTML = `<option value="">全部專案</option>` + projects.map((p) => `<option>${esc(p)}</option>`).join('');
    R.project.value = keep;
    const list = all
      .filter((r) => R.status.value === 'all' || r.status === R.status.value)
      .filter((r) => !R.project.value || (r.project || '未分類') === R.project.value);
    const box = $('#r-list');
    if (!list.length) {
      box.innerHTML = `<div class="empty">${all.length ? '沒有符合的頁面檢查' : '還沒有頁面檢查。打開你的 webapp，按 Alt+Shift+A 開始標註。'}</div>`;
      return;
    }
    box.innerHTML = '';
    for (const r of list) {
      const open = r.notes.filter((n) => n.status !== 'done').length;
      const div = document.createElement('div');
      div.className = 'review';
      const sync = r.dirty || r.snapshotDirty ? '待同步' : r.syncedPath ? '已同步' : '只在瀏覽器';
      div.innerHTML = `
        <div class="thumb">${r.snapshot ? '' : '沒有快照'}</div>
        <div>
          <h3>${esc(r.title)}${r.status === 'closed' ? '<span class="badge-closed">已結束</span>' : ''}</h3>
          <div class="url"><a href="${esc(r.url)}" target="_blank">${esc(r.url)}</a></div>
          <div class="meta">${esc(r.project || '未分類')}・建立 ${DN.formatDateTime(r.createdAt)}${
            r.snapshot ? `・快照 ${DN.formatDateTime(r.snapshot.takenAt)}` : ''
          }・${sync}</div>
          <div class="meta counts">待處理 <b>${open}</b>・已完成 ${r.notes.length - open}</div>
          <div class="actions">
            ${r.snapshot ? '<button class="link" data-a="view">開啟檢視</button>' : ''}
            <button class="link" data-a="copy">複製修改清單</button>
            <button class="link quiet" data-a="toggle">${r.status === 'open' ? '結束這次檢查' : '重新開啟'}</button>
            <button class="link quiet danger" data-a="delete">刪除</button>
          </div>
        </div>`;
      if (r.snapshot) {
        store.get('snapshot:' + r.id, null).then((src) => {
          if (src) div.querySelector('.thumb').style.backgroundImage = `url("${src}")`;
        });
      }
      div.querySelector('[data-a=copy]').onclick = async () => {
        const ok = await DN.copyText(DN.reviewToMarkdown(r, { forClaude: true }));
        toast(ok ? '已複製，可以直接貼給 Claude' : '複製失敗');
      };
      const view = div.querySelector('[data-a=view]');
      if (view) view.onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('viewer/viewer.html?id=' + r.id) });
      div.querySelector('[data-a=toggle]').onclick = async () => {
        if (r.status === 'closed') {
          const other = Object.values(reviews).find((x) => x.pageKey === r.pageKey && x.status === 'open' && x.id !== r.id);
          if (other) return toast('這頁已經有一個進行中的檢查，請先結束它');
        }
        await store.updateReview(r.id, (cur) => ({ ...cur, status: cur.status === 'open' ? 'closed' : 'open' }));
      };
      div.querySelector('[data-a=delete]').onclick = async () => {
        if (!confirm(`刪除「${r.title}」這次頁面檢查？\nGitHub 上對應的資料夾也會一起刪除。`)) return;
        await store.updateReview(r.id, () => null);
      };
      box.appendChild(div);
    }
  }

  // =====================================================================
  // 設定
  // =====================================================================
  async function renderSettings() {
    const s = await store.getSettings();
    $('#s-owner').value = s.github.owner;
    $('#s-repo').value = s.github.repo;
    $('#s-branch').value = s.github.branch || 'main';
    $('#s-token').value = s.github.token;
    renderMap(s.domainMap.length ? s.domainMap : [{ domain: '', project: '' }]);
    renderPerm();
    document.querySelectorAll('input[name="s-display"]').forEach((r) => (r.checked = r.value === s.displayMode));
  }

  function readGithubForm() {
    return {
      owner: $('#s-owner').value.trim(),
      repo: $('#s-repo').value.trim().replace(/\.git$/, ''),
      branch: $('#s-branch').value.trim() || 'main',
      token: $('#s-token').value.trim(),
    };
  }

  // 顯示測試／儲存結果：kind = 'ok'｜'err'｜''（一般灰字）
  function settingsMsg(text, kind = '') {
    const out = $('#s-test-result');
    out.textContent = text;
    out.className = 'hint' + (kind ? ' ' + kind : '');
  }
  // 沒填的欄位標紅框並跳過去；回傳是否都填了
  const GH_FIELDS = [
    ['#s-owner', '帳號'],
    ['#s-repo', 'Repo 名稱'],
    ['#s-token', 'Token'],
  ];
  function checkGithubForm() {
    const missing = GH_FIELDS.filter(([sel]) => !$(sel).value.trim());
    GH_FIELDS.forEach(([sel]) => $(sel).classList.toggle('invalid', missing.some(([m]) => m === sel)));
    if (missing.length) {
      settingsMsg('還沒填：' + missing.map(([, name]) => name).join('、'), 'err');
      $(missing[0][0]).focus();
    }
    return !missing.length;
  }
  GH_FIELDS.forEach(([sel]) => $(sel).addEventListener('input', (e) => e.target.classList.remove('invalid')));

  $('#s-test').addEventListener('click', async () => {
    if (!checkGithubForm()) return;
    const g = readGithubForm();
    settingsMsg('測試中…');
    try {
      const info = await GH.client(g).testConnection();
      settingsMsg(`✓ 連線成功：${info.fullName}（${info.private ? '私人' : '注意：公開'} repo），記得按「儲存」`, 'ok');
    } catch (e) {
      settingsMsg('✗ ' + e.message, 'err');
    }
  });
  $('#s-save').addEventListener('click', async () => {
    const g = readGithubForm();
    // 全部清空＝取消同步，可以直接存；只填一部分就提醒
    if ((g.owner || g.repo || g.token) && !checkGithubForm()) return;
    await store.patchSettings({ github: g });
    settingsMsg(g.token ? '✓ 已儲存，開始同步' : '已清除 GitHub 設定', g.token ? 'ok' : '');
    toast(g.token ? '已儲存，開始同步…' : '已清除 GitHub 設定');
    if (g.token) chrome.runtime.sendMessage({ type: 'sync-now' });
    renderSync();
  });

  function renderMap(rows) {
    const box = $('#s-map');
    box.innerHTML = '';
    rows.forEach((m) => addMapRow(m));
  }
  function addMapRow(m = { domain: '', project: '' }) {
    const row = document.createElement('div');
    row.className = 'map-row';
    row.innerHTML = `<input class="d" placeholder="網址開頭，例如 photo-ai-demo.vercel.app 或 alicenoted.github.io/tarot-app" value="${esc(m.domain)}">
      <input class="p" placeholder="專案名稱" value="${esc(m.project)}">
      <button class="icon" title="刪除" aria-label="刪除這筆">${icon('x')}</button>`;
    row.querySelector('button').onclick = () => row.remove();
    $('#s-map').appendChild(row);
  }
  $('#s-map-add').addEventListener('click', () => addMapRow());
  $('#s-map-save').addEventListener('click', async () => {
    const domainMap = [...document.querySelectorAll('.map-row')]
      .map((r) => ({ domain: r.querySelector('.d').value.trim().replace(/^https?:\/\//, ''), project: r.querySelector('.p').value.trim() }))
      .filter((m) => m.domain && m.project);
    await store.patchSettings({ domainMap });
    toast('已儲存對照表');
  });

  const ALL = { origins: ['<all_urls>'] };
  async function renderPerm() {
    const has = await chrome.permissions.contains(ALL);
    $('#s-perm').textContent = has ? '✓ 已允許' : '尚未允許';
    $('#s-perm-btn').textContent = has ? '取消允許' : '允許';
  }
  $('#s-perm-btn').addEventListener('click', async () => {
    const has = await chrome.permissions.contains(ALL);
    if (has) await chrome.permissions.remove(ALL);
    else await chrome.permissions.request(ALL);
    renderPerm();
  });
  document.querySelectorAll('input[name="s-display"]').forEach((r) =>
    r.addEventListener('change', async () => {
      const out = $('#s-display-result');
      if (r.value === 'sidepanel') {
        // 側邊欄沒有「點圖示」的臨時權限，要整體允許才讀得到目前分頁
        const ok = (await chrome.permissions.contains(ALL)) || (await chrome.permissions.request(ALL));
        out.textContent = ok
          ? '✓ 已改成側邊欄，點擴充功能圖示試試看'
          : '已改成側邊欄，但沒有允許「存取所有網站」：側邊欄會讀不到目前分頁，標註請改用 Alt+Shift+A';
        renderPerm();
      } else {
        out.textContent = '✓ 已改成小視窗';
      }
      await store.patchSettings({ displayMode: r.value });
    })
  );
  // --- Google Drive ---
  async function renderDrive() {
    const { drive } = await store.getSettings();
    const st = await store.get('driveState', {});
    const on = !!drive.email;
    const waiting = Object.values(atts).filter((a) => a.status !== 'done').length;
    $('#d-redirect').textContent = DNDrive.redirectUrl();
    $('#d-off').hidden = on;
    $('#d-on').hidden = !on;
    $('#d-email').textContent = on ? (st.needsReconnect ? '需要重新連接 ' : '✓ 已連接 ') + drive.email : '';
    $('#d-email').className = 'grow hint ' + (st.needsReconnect ? 'err' : 'ok');
    $('#d-again').hidden = !st.needsReconnect;
    $('#d-state').textContent = [waiting ? `${waiting} 個檔案還沒上傳` : '', on && st.error ? st.error : ''].filter(Boolean).join('。');
  }
  async function connectDrive() {
    const input = $('#d-client');
    const clientId = input.value.trim();
    const out = $('#d-result');
    input.classList.toggle('invalid', !/\.apps\.googleusercontent\.com$/.test(clientId));
    if (input.classList.contains('invalid')) {
      out.textContent = '請貼上用戶端 ID，結尾是 .apps.googleusercontent.com';
      out.className = 'hint err';
      return input.focus();
    }
    out.textContent = '等待 Google 登入…';
    out.className = 'hint';
    try {
      await DNDrive.connect(clientId);
      out.textContent = '';
      toast('已連接 Google Drive');
      DN.requestSync();
    } catch (e) {
      out.textContent = e.message || String(e);
      out.className = 'hint err';
    }
    renderDrive();
  }
  $('#d-connect').addEventListener('click', connectDrive);
  $('#d-again').addEventListener('click', connectDrive);
  $('#d-client').value = (await store.getSettings()).drive.clientId;
  $('#d-disconnect').addEventListener('click', async () => {
    if (!confirm('中斷連接？已經上傳的檔案會留在 Drive，之後加入的會先存在這個瀏覽器。')) return;
    await DNDrive.disconnect();
    renderDrive();
  });
  $('#d-copy').addEventListener('click', async () => toast((await DN.copyText(DNDrive.redirectUrl())) ? '已複製網址' : '複製失敗'));

  $('#s-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));

  // --- 備份 ---
  $('#b-export').addEventListener('click', async () => {
    const all = await chrome.storage.local.get(null);
    const withSnap = $('#b-snap').checked;
    const data = {};
    for (const [k, v] of Object.entries(all)) {
      if (k === 'settings') {
        data.settings = { ...v, github: { ...(v.github || {}), token: '' } }; // 不匯出 token
        continue;
      }
      if (!withSnap && (k.startsWith('snapdom:') || k.startsWith('snapshot:'))) continue;
      if (['popupDraft', 'journalDraft', 'syncState', 'driveState', 'driveFolders', 'pendingDriveDeletes'].includes(k)) continue;
      data[k] = v;
    }
    const left = Object.values(atts).filter((a) => a.status !== 'done').length;
    if (left) toast(`注意：${left} 個還沒上傳到 Drive 的圖片、影片不在備份裡`);
    download(`dev-notes-backup-${DN.stamp(Date.now())}.json`, JSON.stringify({ app: 'dev-notes', version: 1, data }, null, 1), 'application/json');
  });
  $('#b-import').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed.app !== 'dev-notes') throw new Error('不是開發筆記的備份檔');
      const d = parsed.data;
      // 心得、頁面檢查以 id 合併（不覆蓋本機已有的）
      const curJ = await store.getJournal();
      const ids = new Set(curJ.map((e) => e.id));
      const addJ = (d.journal || []).filter((e) => !ids.has(e.id));
      await store.set('journal', [...curJ, ...addJ]);
      const curR = await store.getReviews();
      let addR = 0;
      for (const [id, r] of Object.entries(d.reviews || {})) {
        if (!curR[id]) {
          curR[id] = r;
          addR++;
        }
      }
      await store.set('reviews', curR);
      for (const [k, v] of Object.entries(d)) {
        if (/^(snapdom|snapshot|att):/.test(k) && !(await store.get(k, null))) await store.set(k, v);
      }
      if (d.settings) {
        const s = await store.getSettings();
        await store.patchSettings({ domainMap: s.domainMap.length ? s.domainMap : d.settings.domainMap || [] });
      }
      toast(`已匯入：心得 ${addJ.length} 則、頁面檢查 ${addR} 個`);
    } catch (e) {
      toast('匯入失敗：' + e.message);
    }
    ev.target.value = '';
  });

  // ---------------- 即時更新 ----------------
  chrome.storage.onChanged.addListener(async (ch, area) => {
    if (area !== 'local') return;
    if (ch.journal) {
      journal = ch.journal.newValue || [];
      atts = await store.getAttachments(journal.flatMap((e) => e.attachments || []));
      renderJournal();
    }
    const changed = Object.keys(ch).filter((k) => k.startsWith('att:'));
    if (changed.length) {
      for (const k of changed) {
        if (ch[k].newValue) atts[k.slice(4)] = ch[k].newValue;
        else delete atts[k.slice(4)];
      }
      refreshAtts(new Set(changed.map((k) => k.slice(4))));
    }
    if (changed.length || ch.journal || ch.driveState || ch.settings) renderDrive();
    if (ch.reviews) {
      reviews = ch.reviews.newValue || {};
      renderReviews();
    }
    if (ch.journal || ch.reviews || ch.syncState || ch.pendingDeletes || ch.settings) renderSync();
  });

  renderJournal();
  renderReviews();
  renderSettings();
  renderSync();
  renderDrive();
})();
