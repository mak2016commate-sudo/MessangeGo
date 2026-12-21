/* MessangeGo — сайт. Без зависимостей. */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  /* ───── значки: шрифт урезан до нужных значков (53 КБ вместо 5 МБ), имя → символ ───── */
  const ICONS = {"add":"e145","android":"e859","animated_images":"f49a","arrow_forward":"e5c8","arrow_upward":"e5d8","auto_awesome":"e65f","auto_delete":"ea4c","block":"e033","chat_bubble":"e0ca","check":"e5ca","check_circle":"e86c","close":"e14c","cloud":"e2bd","cloud_done":"e2bf","computer":"e30a","contacts":"e0ba","content_copy":"e14d","contrast":"eb37","dark_mode":"e51c","deployed_code":"f720","desktop_windows":"e30c","devices":"e326","diamond":"ead5","diversity_2":"f8d8","dns":"e875","download":"e171","edit":"e150","expand_more":"e5cf","flutter_dash":"e00b","forum":"e0bf","fullscreen":"e5d0","fullscreen_exit":"e5d1","graphic_eq":"e1b8","help":"e887","home":"e88a","info":"e88e","install_desktop":"eb71","light_mode":"e518","lock":"e88d","mark_email_read":"e9fd","menu":"e5d2","mic":"e31d","notifications_active":"e7f7","open_in_new":"e895","palette":"e3b7","pause":"e034","phone_iphone":"e325","photo_library":"e413","play_arrow":"e037","play_circle":"e038","public":"e80b","replay":"e042","rocket_launch":"eb9b","schedule":"e192","search":"ef7a","send":"e163","shield_lock":"f686","smartphone":"e0d4","sms":"e0d8","terminal":"eb8e","usb":"e1e0","verified":"e031","volume_off":"e04f","volume_up":"e050","wallpaper":"e1bc"};
  const iconize = (el) => {
    const n = el.textContent.trim();
    const u = ICONS[n];
    if (u) { el.dataset.icon = n; el.textContent = String.fromCodePoint(parseInt(u, 16)); }
  };
  document.querySelectorAll('.ms').forEach(iconize);
  new MutationObserver((list) => {
    for (const m of list) {
      const t = m.type === 'characterData' ? m.target.parentElement : m.target;
      if (t?.classList?.contains('ms')) iconize(t);
      for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.classList.contains('ms')) iconize(n); n.querySelectorAll?.('.ms').forEach(iconize); }
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true });


  const root = document.documentElement;
  const TABS = ['home', 'features', 'security', 'plus', 'download', 'server', 'faq'];

  /* ───── тема и акцент ───── */
  const ACCENTS = {
    violet: { name: 'Фиалка', dark: ['#CFBCFF', '#37206D', '#4E3A86', '#EADDFF', '#F2B8CB', '#633B49', '#FFD9E3'], light: ['#6750A4', '#FFFFFF', '#EADDFF', '#21005D', '#7D5260', '#FFD8E4', '#31111D'], dot: '#6750A4' },
    blue: { name: 'Океан', dark: ['#A8C7FA', '#062E6F', '#0842A0', '#D3E3FD', '#C2E7FF', '#004A77', '#C2E7FF'], light: ['#0B57D0', '#FFFFFF', '#D3E3FD', '#041E49', '#00639B', '#C2E7FF', '#001D35'], dot: '#0B57D0' },
    green: { name: 'Лес', dark: ['#8BD88E', '#00390A', '#1B5E20', '#B7F0BA', '#A0CFD4', '#1F4D52', '#BCEBF0'], light: ['#146C2E', '#FFFFFF', '#B7F0BA', '#002106', '#3A656A', '#BCEBF0', '#001F23'], dot: '#146C2E' },
    rose: { name: 'Роза', dark: ['#FFB1C6', '#5E1133', '#7A2949', '#FFD9E2', '#F1BC94', '#663F1F', '#FFDCC2'], light: ['#9C4062', '#FFFFFF', '#FFD9E2', '#3E001E', '#7C5635', '#FFDCC2', '#2E1500'], dot: '#B3261E' },
    orange: { name: 'Закат', dark: ['#FFB68A', '#522300', '#7A3E10', '#FFDBC8', '#D9C58D', '#534619', '#F6E1A6'], light: ['#8C4A00', '#FFFFFF', '#FFDCC2', '#2E1500', '#6A5E2F', '#F6E1A6', '#221B00'], dot: '#E8710A' },
  };
  const KEYS = ['--p', '--onp', '--pc', '--onpc', '--t', '--tc', '--ontc'];
  let theme = localStorage.getItem('mg-site-theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  let accent = localStorage.getItem('mg-site-accent') || 'violet';
  const applyTheme = () => {
    root.dataset.theme = theme;
    const a = ACCENTS[accent] || ACCENTS.violet;
    a[theme].forEach((v, i) => root.style.setProperty(KEYS[i], v));
    $('#themeBtn .ms').textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
    $('meta[name=theme-color]').content = theme === 'dark' ? '#121016' : '#FDF7FF';
    $$('.accent').forEach((b) => b.classList.toggle('sel', b.dataset.accent === accent));
  };
  const accentsEl = $('#accents');
  for (const [id, a] of Object.entries(ACCENTS)) {
    const b = document.createElement('button');
    b.className = 'accent';
    b.dataset.accent = id;
    b.title = a.name;
    b.style.background = a.dot;
    b.innerHTML = '<span class="ms">check</span>';
    b.onclick = () => { accent = id; localStorage.setItem('mg-site-accent', id); applyTheme(); toast('Палитра «' + a.name + '»'); };
    accentsEl.append(b);
  }
  $('#themeBtn').onclick = () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('mg-site-theme', theme);
    const go = () => applyTheme();
    document.startViewTransition ? document.startViewTransition(go) : go();
  };
  applyTheme();

  /* ───── вкладки ───── */
  const indicator = $('.tab-indicator');
  const moveIndicator = () => {
    const t = $('.tab.active');
    if (!t) return;
    if (!indicator.dataset.placed) { indicator.style.transition = 'none'; requestAnimationFrame(() => requestAnimationFrame(() => { indicator.style.transition = ''; })); indicator.dataset.placed = '1'; }
    indicator.style.width = t.offsetWidth + 'px';
    indicator.style.transform = `translateX(${t.offsetLeft}px)`;
  };
  let current = null;
  const show = (id, push = true) => {
    document.dispatchEvent(new Event('mg:tab'));
    if (!TABS.includes(id)) id = 'home';
    if (id === current) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    current = id;
    $$('.tab').forEach((t) => { const on = t.dataset.tab === id; t.classList.toggle('active', on); t.setAttribute('aria-selected', on); });
    $$('.panel').forEach((p) => { p.hidden = p.id !== id; });
    requestAnimationFrame(moveIndicator);
    if (push) history.pushState(null, '', '#' + id);
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    observeReveals($('#' + id));
    if (id === 'home') runCounters();
    if (id === 'security') runOtp();
    document.title = (id === 'home' ? '' : $(`.tab[data-tab="${id}"] span:not(.ms)`).textContent.trim() + ' · ') + 'MessangeGo — мессенджер для своих';
  };
  $$('.tab').forEach((t) => (t.onclick = () => show(t.dataset.tab)));
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-tab-link]');
    if (!a) return;
    e.preventDefault();
    show(a.dataset.tabLink);
  });
  addEventListener('popstate', () => show(location.hash.slice(1), false));
  addEventListener('resize', moveIndicator);
  document.fonts?.ready.then(moveIndicator);

  /* ───── появление при прокрутке ───── */
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }, { threshold: 0.12 });
  function observeReveals(panel) {
    $$('.reveal', panel).forEach((el, i) => {
      el.classList.remove('in');
      el.style.setProperty('--i', i % 8);
      io.observe(el);
    });
    // То, что уже на экране, показываем сразу, не дожидаясь наблюдателя
    requestAnimationFrame(() => $('.reveal', panel).forEach((el) => {
      if (el.getBoundingClientRect().top < innerHeight) { el.classList.add('in'); io.unobserve(el); }
    }));
  }

  /* ───── подсветка карточек за курсором и наклон макета ───── */
  // не чаще одного раза за кадр — иначе при движении мыши страница пересчитывается сотни раз в секунду
  const perFrame = (fn) => { let ev = null; return (e) => { if (!ev) requestAnimationFrame(() => { fn(ev); ev = null; }); ev = e; }; };
  document.addEventListener('pointermove', perFrame((e) => {
    const c = e.target.closest?.('.glow');
    if (c) {
      const r = c.getBoundingClientRect();
      c.style.setProperty('--mx', e.clientX - r.left + 'px');
      c.style.setProperty('--my', e.clientY - r.top + 'px');
    }
  }), { passive: true });
  const mock = $('.mock');
  const visual = $('.hero-visual');
  visual.addEventListener('pointermove', perFrame((e) => {
    const r = visual.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    mock.style.transform = `rotateY(${-10 + x * 14}deg) rotateX(${5 - y * 10}deg)`;
  }), { passive: true });
  visual.addEventListener('pointerleave', () => { mock.style.transform = ''; });

  /* ───── видео-обзор ───── */
  (() => {
    const film = $('#film');
    if (!film) return;
    const v = $('#filmVideo'), fill = $('#filmFill'), buf = $('#filmBuf'), time = $('#filmTime'), track = $('#filmTrack');
    const fmt = (s) => (isFinite(s) ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '0:00');
    const icon = (btn, name) => { $('.ms', btn).textContent = name; };
    // качество: 4K для больших экранов, 1080p для телефонов и экономии трафика
    const conn = navigator.connection || {};
    const big = Math.max(screen.width, screen.height) * (window.devicePixelRatio || 1) >= 2400;
    let q = big && !conn.saveData && !/^(slow-2g|2g|3g)$/.test(conn.effectiveType || '') ? '4k' : 'hd';
    const qBtn = $('#filmQ');
    const setQ = (next, keepTime) => {
      const t = keepTime ? v.currentTime : 0, wasPlaying = keepTime && !v.paused;
      q = next;
      qBtn.textContent = q === '4k' ? '4K' : 'HD';
      v.src = v.dataset[q === '4k' ? '4k' : 'hd'];
      if (keepTime) v.addEventListener('loadedmetadata', () => { v.currentTime = t; if (wasPlaying) v.play(); }, { once: true });
    };
    const ensureSrc = () => { if (!v.getAttribute('src')) setQ(q, false); };
    qBtn.textContent = q === '4k' ? '4K' : 'HD';
    qBtn.addEventListener('click', () => setQ(q === '4k' ? 'hd' : '4k', true));
    const play = () => { ensureSrc(); return v.play().catch(() => {}); };
    const toggle = () => (v.paused || v.ended ? play() : v.pause());
    $('#filmPlay').addEventListener('click', () => { v.muted = false; play(); });
    // подгрузка: показываем крутилку, а не замершую картинку
    // 4K-файла нет (например, сайт открыт из приложения) — тихо переключаемся на 1080p
    v.addEventListener('error', () => { if (q === '4k') { setQ('hd', true); v.play().catch(() => {}); } });
    v.addEventListener('waiting', () => film.classList.add('buffering'));
    for (const ev of ['playing', 'pause', 'canplay', 'seeked']) v.addEventListener(ev, () => film.classList.remove('buffering'));
    v.addEventListener('loadedmetadata', () => { const m = Math.round(v.duration / 6) / 10; $('#filmLen').textContent = String(m).replace('.', ',') + ' мин'; });
    v.addEventListener('click', toggle);
    $('#filmToggle').addEventListener('click', toggle);
    v.addEventListener('play', () => { film.classList.add('playing', 'started'); film.classList.remove('paused'); icon($('#filmToggle'), 'pause'); });
    v.addEventListener('pause', () => { film.classList.add('paused'); icon($('#filmToggle'), 'play_arrow'); });
    v.addEventListener('ended', () => { film.classList.remove('playing', 'started'); icon($('#filmToggle'), 'replay'); });
    v.addEventListener('timeupdate', () => {
      fill.style.width = (v.currentTime / v.duration) * 100 + '%';
      time.textContent = fmt(v.currentTime) + ' / ' + fmt(v.duration);
    });
    v.addEventListener('progress', () => { if (v.buffered.length) buf.style.width = (v.buffered.end(v.buffered.length - 1) / v.duration) * 100 + '%'; });
    const seek = (e) => { const r = track.getBoundingClientRect(); v.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * v.duration; };
    track.addEventListener('pointerdown', (e) => { seek(e); track.setPointerCapture(e.pointerId); track.onpointermove = seek; });
    track.addEventListener('pointerup', () => { track.onpointermove = null; });
    $('#filmMute').addEventListener('click', () => { v.muted = !v.muted; icon($('#filmMute'), v.muted ? 'volume_off' : 'volume_up'); });
    $('#filmFull').addEventListener('click', () => { const f = $('.film-frame', film); document.fullscreenElement ? document.exitFullscreen() : (f.requestFullscreen?.() || v.webkitEnterFullscreen?.()); });
    // ушли с вкладки — ставим на паузу
    document.addEventListener('mg:tab', () => { if (!v.paused) v.pause(); });
  })();

  /* ───── живой чат в макете ───── */
  const SCRIPT = [
    ['in', 'Кстати, включи двухэтапную проверку 🔐'],
    ['out', 'Уже! Код пришёл на почту за секунду'],
    ['in', 'Красота. Тогда вечером в 🛋️ Лобби?'],
    ['out', 'Договорились 🎧'],
    ['in', 'Привет! Ты уже поставил MessangeGo? 👋'],
    ['out', 'Да, только что. Тут всё круглое, как на Pixel'],
    ['in', 'Залетай вечером в эфир 🎧'],
  ];
  const msgs = $('#mockMsgs');
  let step = 0;
  const addMsg = () => {
    const [side, text] = SCRIPT[step++ % SCRIPT.length];
    const push = (el) => { msgs.append(el); while (msgs.children.length > 5) msgs.firstElementChild.remove(); };
    if (side === 'in') {
      const t = document.createElement('div');
      t.className = 'b in typing';
      t.innerHTML = '<i></i><i></i><i></i>';
      push(t);
      setTimeout(() => { t.className = 'b in'; t.textContent = text; }, 1300);
    } else {
      const b = document.createElement('div');
      b.className = 'b out';
      b.textContent = text;
      push(b);
    }
  };
  setInterval(() => { if (!document.hidden && current === 'home') addMsg(); }, 3200);

  /* ───── счётчики ───── */
  function runCounters() {
    $$('[data-count]').forEach((el) => {
      const to = Number(el.dataset.count);
      const suf = el.dataset.suffix || '';
      const t0 = performance.now();
      const tick = (t) => {
        const k = Math.min(1, (t - t0) / 1200);
        el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))) + suf;
        if (k < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  /* ───── демо ввода кода ───── */
  let otpTimer;
  function runOtp() {
    clearTimeout(otpTimer);
    const cells = $$('#otpDemo i');
    const ok = $('.otp-ok');
    const code = String(Math.floor(100000 + Math.random() * 900000));
    cells.forEach((c) => { c.textContent = ''; c.className = ''; });
    ok.classList.remove('show');
    let i = 0;
    const next = () => {
      cells.forEach((c, j) => c.classList.toggle('cur', j === i));
      if (i < 6) { cells[i].textContent = code[i]; cells[i].className = 'f'; i++; otpTimer = setTimeout(next, 260); }
      else { ok.classList.add('show'); otpTimer = setTimeout(() => current === 'security' && runOtp(), 3500); }
    };
    otpTimer = setTimeout(next, 700);
  }

  /* ───── загрузки ───── */
  const fmtSize = (b) => (b / 1024 / 1024).toFixed(1).replace('.', ',') + ' МБ';
  const note = (html) => { const n = $('#dlNote'); n.hidden = false; n.lastElementChild.innerHTML = html; };
  // все файлы выпуска: kind → { name, size, url }
  const FILES = {};
  const setFile = (kind, file) => {
    FILES[kind] = file;
    $$(`[data-file="${kind}"]`).forEach((a) => { a.href = file.url; a.setAttribute('download', file.name); a.dataset.ready = '1'; });
    $$(`[data-size="${kind}"]`).forEach((s) => { s.textContent = fmtSize(file.size); });
  };

  /* ───── «Скачать Hub»: устройство → (формат для Linux) → файл и инструкция ───── */
  (() => {
    const wiz = $('#hubWizard'); if (!wiz) return;
    const steps = $$('.hubw-step', wiz);
    const show = (name) => {
      steps.forEach((st) => { st.hidden = st.dataset.step !== name; });
      const cur = steps.find((st) => st.dataset.step === name);
      if (cur) { cur.classList.remove('in'); void cur.offsetWidth; cur.classList.add('in'); }
      wiz.classList.toggle('open', !!name);
    };
    const ua = navigator.userAgent;
    const guess = /Android/i.test(ua) ? 'android' : /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' : /Linux|X11|CrOS/i.test(ua) ? 'linux' : /Windows/i.test(ua) ? 'windows' : null;
    const names = { windows: 'Windows', linux: 'Linux', android: 'Android', ios: 'iPhone' };
    if (guess) {
      $('#hubDetected').textContent = 'похоже, у вас ' + names[guess];
      $(`[data-device="${guess}"]`, wiz)?.classList.add('guess');
    }
    // что скачивать: Hub, если он есть в выпуске, иначе — само приложение
    const PLAN = {
      windows: () => (FILES['hub-win'] ? { file: FILES['hub-win'], hub: true, how: [
        'Откройте скачанный файл — Hub установится в один клик.',
        'Если Windows покажет «Система Windows защитила ваш компьютер», нажмите <b>Подробнее → Выполнить в любом случае</b>.',
        'В Hub нажмите <b>«Установить»</b> — он скачает и поставит MessangeGo, а потом будет обновлять его сам.',
      ] } : { file: FILES.setup, how: ['Откройте скачанный установщик и следуйте шагам.', 'Если Windows покажет «Система Windows защитила ваш компьютер», нажмите <b>Подробнее → Выполнить в любом случае</b>.'] }),
      appimage: () => (FILES['hub-linux'] ? { file: FILES['hub-linux'], hub: true, how: [
        'Откройте свойства файла и включите <b>«Разрешить запуск как программу»</b> — или в терминале: <code>chmod +x MessangeGo-Hub-*.AppImage</code>.',
        'Запустите его двойным щелчком. Если система попросит FUSE — поставьте пакет <code>libfuse2</code>.',
        'В Hub нажмите <b>«Установить»</b> — MessangeGo появится в меню приложений.',
      ] } : { file: FILES.linux, how: ['<code>chmod +x MessangeGo-*.AppImage</code> и запуск двойным щелчком.'] }),
      deb: () => (FILES['hub-deb'] ? { file: FILES['hub-deb'], hub: true, how: [
        'Откройте файл в «Центре приложений» — или в терминале: <code>sudo apt install ./MessangeGo-Hub-*.deb</code>.',
        'Запустите <b>MessangeGo Hub</b> из меню приложений.',
        'Нажмите <b>«Установить»</b> — Hub поставит MessangeGo и будет его обновлять.',
      ] } : { file: FILES.deb, how: ['<code>sudo apt install ./MessangeGo-*.deb</code> — и MessangeGo появится в меню.'] }),
      flatpak: () => ({ file: FILES.flatpak, how: [
        'Flatpak — это сразу MessangeGo (Hub внутри песочницы Flatpak работать не может).',
        'Откройте файл в «Центре приложений» (GNOME Software, Discover) или выполните <code>flatpak install MessangeGo-*.flatpak</code>.',
        'Запуск — из меню или командой <code>flatpak run com.messangego.app</code>. Новые версии: скачайте файл ещё раз и откройте.',
      ] }),
      android: () => ({ file: FILES.android, how: [
        'Hub — программа для компьютера, а на телефон сразу скачивается MessangeGo.',
        'Откройте скачанный файл <b>.apk</b> и разрешите установку из этого источника, если телефон спросит.',
        'Новая версия: снова нажмите «Скачать Hub» → Android и поставьте поверх — все чаты сохранятся.',
      ] }),
      ios: () => ({ file: FILES.ios, how: [
        'Hub — программа для компьютера, а для iPhone скачивается файл <b>.ipa</b> с MessangeGo.',
        'Установите <b>Sideloadly</b> на компьютер, подключите iPhone кабелем и перетащите .ipa в окно Sideloadly → Start.',
        'На iPhone: <b>Настройки → Основные → VPN и управление устройством</b> → доверять.',
      ] }),
    };
    const dl = $('#hubAgain');
    const start = (key) => {
      const p = PLAN[key]();
      if (!p.file) {
        if (ghRepo) { window.open(`https://github.com/${ghRepo}/releases`, '_blank', 'noopener'); toast('Открываю страницу выпусков на GitHub'); }
        else toast('Файлы ещё загружаются — попробуйте через пару секунд');
        return;
      }
      $('#hubDoneTitle').textContent = p.hub ? 'Hub скачивается' : 'MessangeGo скачивается';
      $('#hubFileName').textContent = p.file.name;
      $('#hubFileSize').textContent = p.file.size ? fmtSize(p.file.size) : '';
      dl.href = p.file.url; dl.setAttribute('download', p.file.name);
      dl.click(); // сама загрузка — по ссылке «Скачать ещё раз»
      $('#hubHowto').innerHTML = p.how.map((h) => `<li>${h}</li>`).join('');
      $('[data-back]', $('[data-step="done"]', wiz)).dataset.back = key === 'appimage' || key === 'deb' || key === 'flatpak' ? 'linux' : 'device';
      show('done');
      toast('Загрузка началась — ' + p.file.name);
    };
    $('#hubGo').addEventListener('click', () => show(wiz.classList.contains('open') ? null : 'device'));
    wiz.addEventListener('click', (e) => {
      const d = e.target.closest('[data-device]');
      if (d) { if (d.dataset.device === 'linux') show('linux'); else start(d.dataset.device); return; }
      const f = e.target.closest('[data-format]');
      if (f) { start(f.dataset.format); return; }
      const back = e.target.closest('[data-back]');
      if (back) show(back.dataset.back);
    });
    // кнопка «Скачать» наверху сразу открывает выбор устройства
    $$('[data-dl-primary]').forEach((a) => a.addEventListener('click', () => setTimeout(() => show('device'), 50)));
  })();
  const kindOf = (name) => (/hub.*\.exe$/i.test(name) ? 'hub-win' : /hub.*\.appimage$/i.test(name) ? 'hub-linux' : /hub.*\.deb$/i.test(name) ? 'hub-deb' : /setup.*\.exe$/i.test(name) ? 'setup' : /portable.*\.exe$/i.test(name) ? 'portable' : /\.ipa$/i.test(name) ? 'ios' : /\.apk$/i.test(name) ? 'android' : /\.appimage$/i.test(name) ? 'linux' : /\.deb$/i.test(name) ? 'deb' : /\.flatpak$/i.test(name) ? 'flatpak' : 'other');
  // посетитель с Linux — главная кнопка ведёт на версию для Linux
  const onLinux = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
  if (/Android/.test(navigator.userAgent)) $('[data-dl-primary]').forEach((a) => { const t = a.querySelector('span:last-child'); if (t) t.textContent = 'Скачать для Android'; });
  if (onLinux) $$('[data-dl-primary]').forEach((a) => { const t = a.querySelector('span:last-child'); if (t) t.textContent = 'Скачать для Linux'; });
  // Сайт на GitHub Pages (логин.github.io/репозиторий) — файлы берём из GitHub Releases
  let ghRepo = (() => {
    if (window.MG_GITHUB) return window.MG_GITHUB;
    const m = location.hostname.match(/^([\w-]+)\.github\.io$/i);
    if (!m) return null;
    const repo = location.pathname.split('/').filter(Boolean)[0];
    return repo ? `${m[1]}/${repo}` : `${m[1]}/${m[1]}.github.io`;
  })();
  const fromGithub = () => fetch(`https://api.github.com/repos/${ghRepo}/releases/latest`).then((r) => (r.ok ? r.json() : Promise.reject())).then((rel) => {
    const assets = (rel.assets || []).map((a) => ({ name: a.name, size: a.size, url: a.browser_download_url, kind: kindOf(a.name) }));
    if (!assets.length) return Promise.reject();
    $('#dlNote').hidden = true;
    setVersion(String(rel.tag_name || '').replace(/^v/, '') || rel.name);
    for (const f of assets) setFile(f.kind, f);
  });
  // release.json записывает сборка сайта после каждого выпуска — без лимитов GitHub API
  const fromReleaseJson = () => fetch('release.json?t=' + Date.now()).then((r) => (r.ok ? r.json() : Promise.reject())).then((rel) => {
    if (!rel.files?.length) return Promise.reject();
    $('#dlNote').hidden = true;
    if (rel.version) setVersion(rel.version);
    for (const f of rel.files) setFile(kindOf(f.name), f);
  });
  const fallback = () => {
    if (ghRepo) { fromReleaseJson().catch(() => fromGithub()).catch(fallbackStatic); return; }
    fallbackStatic();
  };
  const fallbackStatic = () => {
    // Статический хостинг: файлы лежат рядом, в папке downloads/
    fetch('downloads/files.json').then((r) => (r.ok ? r.json() : Promise.reject())).then((list) => {
      for (const f of list.files || []) setFile(f.kind, { ...f, url: 'downloads/' + encodeURIComponent(f.name) });
      if (list.version) setVersion(list.version);
    }).catch(() => note(ghRepo
      ? `Не получилось загрузить список файлов — скачайте нужный со страницы выпусков: <a href="https://github.com/${ghRepo}/releases" target="_blank" rel="noopener"><b>github.com/${ghRepo}/releases</b></a>.`
      : 'Установщик пока не выложен. Владельцу: опубликуйте проект на GitHub (инструкция в docs/HOSTING.md) — сайт сам возьмёт файлы из GitHub Releases.'));
  };
  const setVersion = (v) => { $$('[data-version], [data-version-v]').forEach((el) => { el.textContent = v; }); };
  fetch('/api/downloads').then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => {
    if (d.github && !ghRepo) ghRepo = d.github;
    if (!d.files?.length) return fallback();
    setVersion(d.version);
    for (const f of d.files) setFile(f.kind === 'other' ? kindOf(f.name) : f.kind, f);
  }).catch(fallback);
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-file]');
    if (!a) return;
    if (!a.dataset.ready) {
      e.preventDefault();
      if (ghRepo) { window.open(`https://github.com/${ghRepo}/releases`, '_blank', 'noopener'); toast('Открываю страницу выпусков на GitHub'); }
      else { toast('Установщик ещё не выложен — подробности ниже'); $('#dlNote')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      return;
    }
    toast('Загрузка началась — ' + a.getAttribute('download'));
  });

  /* ───── копирование ───── */
  document.addEventListener('click', (e) => {
    const b = e.target.closest('.copy');
    if (!b) return;
    const text = b.dataset.copy || $('#' + b.dataset.copyFrom).textContent;
    navigator.clipboard?.writeText(text).then(() => toast('Скопировано'));
    b.firstElementChild.textContent = 'check';
    setTimeout(() => { b.firstElementChild.textContent = 'content_copy'; }, 1400);
  });

  let toastTimer;
  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  /* ───── покупка MessangeGo Plus на сайте ───── */
  (() => {
    const API = (window.MG_SERVER || (location.protocol === 'file:' || location.hostname.endsWith('github.io') ? 'https://messangego.onrender.com' : location.origin)).replace(/\/+$/, '');
    const form = $('#plusForm'); if (!form) return;
    const msg = (t, bad) => { const m = $('#plusMsg'); m.hidden = !t; m.textContent = t || ''; m.classList.toggle('bad', !!bad); };
    let nick = null;
    const call = async (path, body) => {
      const slow = setTimeout(() => msg('Облачный сервер просыпается — это бывает до минуты…'), 2500);
      try {
        const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || 'Сервер не ответил, попробуйте ещё раз');
        return d;
      } catch (e) { throw new Error(e.name === 'TimeoutError' || e.name === 'TypeError' ? 'Сервер не отвечает. Проверьте интернет и попробуйте ещё раз' : e.message); }
      finally { clearTimeout(slow); }
    };
    const busy = (b, on) => { b.disabled = on; b.classList.toggle('loading', on); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('#plusFind'); busy(btn, true); msg(''); $('#plusUser').hidden = true;
      try {
        const u = await call('/api/plus/web/lookup', { username: $('#plusNick').value });
        nick = u.username;
        $('#plusName').textContent = u.displayName;
        $('#plusUname').textContent = '@' + u.username + (u.plusUntil ? ' · Plus уже до ' + new Date(u.plusUntil).toLocaleDateString('ru-RU') + ' — оплата продлит ещё на 30 дней' : '');
        const av = $('#plusAv'); av.textContent = ''; av.style.backgroundImage = '';
        // сначала буква; фото — только если оно действительно загрузилось (иначе был пустой кружок)
        av.textContent = [...(u.displayName || u.username || '?').trim()][0]?.toUpperCase() || '?';
        if (u.avatar) { const im = new Image(); im.onload = () => { if (!im.naturalWidth) return; av.textContent = ''; av.style.backgroundImage = 'url("' + im.src + '")'; }; im.src = API + u.avatar; }
        $('#plusUser').hidden = false;
        if (u.mode === 'off' || u.ready === false) { $('#plusPay').disabled = true; msg('Оплата скоро заработает — загляните чуть позже', true); }
        else $('#plusPay').disabled = false;
      } catch (er) { msg(er.message, true); } finally { busy(btn, false); }
    };
    $('#plusPay').onclick = async () => {
      const btn = $('#plusPay'); busy(btn, true); msg('');
      try { const r = await call('/api/plus/web/checkout', { username: nick }); location.href = r.url; }
      catch (er) { msg(er.message, true); busy(btn, false); }
    };
  })();

  $('[data-year]').textContent = new Date().getFullYear();
  show(location.hash.slice(1) || 'home', false);
})();
