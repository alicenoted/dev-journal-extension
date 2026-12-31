// 專案選擇器：小標籤＋輸入框，一則心得可以選好幾個專案。快速記與管理頁共用。掛在 globalThis.DNProjects。
(() => {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  let seq = 0;
  let pressing = false;
  document.addEventListener('pointerdown', () => (pressing = true), true);
  for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => (pressing = false), true);

  // box：放選擇器的空 div；value：一開始選的；options()：回傳所有專案名稱；onChange(list)：有變動時（打字中也會叫）
  function create(box, { value = [], options = () => [], onChange = () => {} } = {}) {
    const menuId = 'proj-menu-' + ++seq;
    let list = [...value];
    let open = false;
    let at = 0;
    let shown = [];
    box.classList.add('proj-pick');
    box.innerHTML = `<input class="proj-input" aria-label="加專案" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${menuId}" autocomplete="off">
      <ul class="proj-menu" id="${menuId}" role="listbox" aria-label="專案" hidden></ul>`;
    const input = box.querySelector('input');
    const menu = box.querySelector('ul');

    // 打到一半、還沒變成標籤的字也算，直接按儲存才不會漏掉
    const current = () => {
      const typed = input.value.trim();
      return typed && !list.includes(typed) ? [...list, typed] : [...list];
    };

    function draw() {
      box.querySelectorAll('.proj-chip').forEach((c) => c.remove());
      for (const p of list) {
        const chip = document.createElement('span');
        chip.className = 'proj-chip';
        chip.innerHTML = `<span>${esc(p)}</span><button type="button" title="移除" aria-label="移除 ${esc(p)}"><svg class="i" aria-hidden="true"><use href="../lib/icons.svg#x"/></svg></button>`;
        chip.querySelector('button').onclick = () => {
          list = list.filter((x) => x !== p);
          open = false;
          input.focus();
          draw();
          onChange(current());
        };
        box.insertBefore(chip, input);
      }
      input.placeholder = list.length ? '＋加專案' : '選擇或輸入專案';
      drawMenu();
    }
    function drawMenu() {
      const q = input.value.trim();
      const all = [...new Set(options().filter(Boolean))];
      shown = all.filter((n) => !list.includes(n) && n.toLowerCase().includes(q.toLowerCase())).map((name) => ({ name }));
      if (q && !all.includes(q) && !list.includes(q)) shown.push({ name: q, isNew: true });
      at = Math.max(0, Math.min(at, shown.length - 1));
      menu.hidden = !open || !shown.length;
      input.setAttribute('aria-expanded', String(!menu.hidden));
      menu.innerHTML = shown
        .map((o, i) => `<li role="option" id="${menuId}-${i}" aria-selected="${i === at}">${o.isNew ? `新增「${esc(o.name)}」` : esc(o.name)}</li>`)
        .join('');
      if (menu.hidden) return input.removeAttribute('aria-activedescendant');
      input.setAttribute('aria-activedescendant', `${menuId}-${at}`);
      menu.children[at].scrollIntoView({ block: 'nearest' });
      [...menu.children].forEach((li, i) => {
        li.onpointerdown = (ev) => {
          ev.preventDefault(); // 不要讓輸入框失焦
        };
        li.onclick = () => add(shown[i].name);
      });
    }
    function add(name) {
      if (!list.includes(name)) list.push(name);
      input.value = '';
      at = 0;
      open = false;
      draw();
      onChange(current());
    }

    const commit = () => {
      const typed = input.value.trim();
      if (typed && document.activeElement !== input) add(typed);
    };

    box.addEventListener('click', (ev) => {
      if (ev.target.closest('.proj-chip, .proj-menu')) return;
      input.focus();
      open = true;
      drawMenu();
    });
    input.addEventListener('input', () => {
      open = true;
      at = 0;
      drawMenu();
      onChange(current());
    });
    input.addEventListener('blur', () => {
      open = false;
      drawMenu();
      // 變成標籤可能會換行，把下面的按鈕往下推；正在點別的東西時，等放開再變
      if (pressing) document.addEventListener('pointerup', () => setTimeout(commit), { once: true });
      else commit();
    });
    input.addEventListener('keydown', (ev) => {
      if (ev.isComposing || ev.keyCode === 229) return; // 中文輸入法選字中
      if (ev.metaKey || ev.ctrlKey) return; // ⌘+Enter 是儲存
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (open) at += ev.key === 'ArrowDown' ? 1 : -1;
        open = true;
        drawMenu();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        if (open && shown[at]) return add(shown[at].name);
        open = true;
        drawMenu();
      } else if (ev.key === 'Escape' && !menu.hidden) {
        ev.preventDefault();
        ev.stopPropagation(); // 只關選單，不取消編輯
        open = false;
        drawMenu();
      } else if (ev.key === 'Backspace' && !input.value && list.length) {
        list.pop();
        draw();
        onChange(current());
      }
    });
    draw();
    return {
      get value() {
        return current();
      },
      set value(v) {
        list = [...v];
        input.value = '';
        draw();
      },
    };
  }

  globalThis.DNProjects = { create };
})();
