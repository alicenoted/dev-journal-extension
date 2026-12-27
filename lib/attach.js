// 輸入框旁邊的附件區：貼上、拖曳、選檔案、縮圖、移除。快速記與管理頁的編輯共用，掛在 globalThis.DNAttach。
(() => {
  if (globalThis.DNAttach) return;
  const { store } = DN;
  const hasFiles = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');

  // root：在這個範圍內貼上、拖曳都算；box：放縮圖；msg：顯示錯誤
  // onChange：附件有變動時呼叫；onDrag(bool)：檔案拖到上方時的提示
  function create({ root, box, msg, onChange = async () => {}, onDrag = () => {} }) {
    let refs = []; // [{ id, kind }]，存進 entry.attachments
    let original = []; // 這則心得原本就有的：移除要等儲存才生效
    let adding = Promise.resolve(); // 還在讀檔、畫縮圖的

    const say = (t) => {
      msg.textContent = t;
      msg.hidden = !t;
    };
    const isOriginal = (id) => original.some((r) => r.id === id);

    async function render() {
      const list = refs;
      const info = await store.getAttachments(list);
      if (list !== refs) return; // 等待時又變了，讓新的那次畫
      box.hidden = !list.length;
      box.replaceChildren(
        ...list.map((ref) => {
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
          x.className = 'att-x';
          x.textContent = '✕';
          x.setAttribute('aria-label', '移除 ' + (a.name || '附件'));
          x.onclick = async () => {
            refs = refs.filter((r) => r.id !== ref.id);
            render();
            await onChange();
            if (!isOriginal(ref.id)) await DNMedia.discard(ref.id);
          };
          div.append(pic, x);
          return div;
        })
      );
    }

    function addFiles(files) {
      const list = [...files]; // 事件結束後 FileList 會被清空，先複製
      say('');
      adding = adding.then(async () => {
        for (const f of list) {
          try {
            const ref = await DNMedia.add(f);
            refs = [...refs, ref];
            await onChange();
            await render();
          } catch (e) {
            say(e.name === 'QuotaExceededError' ? '瀏覽器空間不足，放不下這個檔案' : e.message || '加入失敗');
          }
        }
      });
      return adding;
    }

    root.addEventListener('paste', (e) => {
      const { files, types } = e.clipboardData;
      if (!files.length) return;
      // Word、Excel 複製文字時也會附一張圖，這時候要的是文字
      if (types.includes('text/plain') && types.includes('text/html')) return;
      e.preventDefault();
      addFiles(files);
    });
    root.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      onDrag(true);
    });
    root.addEventListener('dragleave', (e) => {
      if (!e.relatedTarget || !root.contains(e.relatedTarget)) onDrag(false);
    });
    root.addEventListener('drop', (e) => {
      onDrag(false);
      if (!hasFiles(e)) return;
      e.preventDefault(); // 不然 Chrome 會直接打開那個檔案
      addFiles(e.dataTransfer.files);
    });

    return {
      get refs() {
        return refs;
      },
      addFiles,
      ready: () => adding,
      // 換成另一則心得的附件；from：這則原本就有的（預設同 list）
      load(list = [], from = list) {
        refs = list;
        original = from;
        say('');
        return render();
      },
      // 放棄編輯：這次新加的不要了
      async cancel() {
        await adding;
        const added = refs.filter((r) => !isOriginal(r.id));
        refs = original;
        for (const r of added) await DNMedia.discard(r.id);
      },
      // 儲存之後：原本有、現在移除的，連 Drive 上的檔案一起處理掉
      async commit() {
        const removed = original.filter((o) => !refs.some((r) => r.id === o.id));
        original = refs;
        await store.dropAttachments(removed);
        for (const r of removed) await DNMedia.deleteFile(r.id);
      },
    };
  }

  globalThis.DNAttach = { create, hasFiles };
})();
