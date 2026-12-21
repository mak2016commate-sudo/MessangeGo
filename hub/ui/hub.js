/* MessangeGo Hub — интерфейс */
const $ = (id) => document.getElementById(id);
const S = { info: null, rel: null, det: null, busy: false, method: 'appimage', auto: null, phoneBusy: false };
const C = 2 * Math.PI * 108;

const mb = (b) => (b / 1048576).toFixed(1).replace('.', ',') + ' МБ';
const ms = (name) => `<span class="ms">${name}</span>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function toast(text, ms_ = 3200) {
  const t = $('toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms_);
}

/* ── навигация ── */
document.querySelectorAll('.rail-item').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.rail-item').forEach((x) => x.classList.toggle('selected', x === b));
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + b.dataset.page));
}));
document.querySelectorAll('[data-win]').forEach((b) => b.addEventListener('click', () => hub.win(b.dataset.win)));
document.addEventListener('click', (e) => {
  const u = e.target.closest('[data-url]')?.dataset.url;
  if (u) hub.open(u === 'site' ? S.info.site : u);
});

/* ── волна полосы загрузки ── */
(() => {
  let d = 'M0 7';
  for (let x = 2; x <= 800; x += 2) d += ` L${x} ${(7 + 3.4 * Math.sin((2 * Math.PI * x) / 40)).toFixed(2)}`;
  $('wavePath').setAttribute('d', d);
})();

/* ── кольцо и прогресс ── */
function setStage(mode, p = 0) {
  const st = $('stage');
  st.classList.toggle('busy', mode === 'busy' || mode === 'install');
  st.classList.toggle('indeterminate', mode === 'install');
  st.classList.toggle('done', mode === 'done');
  $('ringBar').style.strokeDashoffset = mode === 'done' ? 0 : C * (1 - p);
  $('ringBar').style.opacity = mode === 'idle' ? 0 : 1;
  $('stagePct').textContent = mode === 'busy' ? Math.round(p * 100) + '%' : '';
}
function showProgress(on, indeterminate = false) {
  $('progress').classList.toggle('hidden', !on);
  $('progress').classList.toggle('indeterminate', indeterminate);
}

const onProgress = (p) => {
  if (p.stage === 'phone') { phoneProgress(p); return; }
  if (p.stage === 'hub') { $('hubBannerText').textContent = p.total ? `Скачиваю новую версию Hub… ${Math.round((p.received / p.total) * 100)}%` : 'Скачиваю…'; return; }
  if (p.stage === 'download') {
    const f = p.total ? p.received / p.total : 0;
    setStage('busy', f);
    showProgress(true);
    $('wavyFill').style.width = (f * 100).toFixed(1) + '%';
    $('progText').textContent = 'Скачиваю MessangeGo ' + (S.rel?.version || '') + '…';
    $('progSize').textContent = p.total ? `${mb(p.received)} из ${mb(p.total)}${p.speed > 0 ? ' · ' + mb(p.speed) + '/с' : ''}` : mb(p.received);
  } else if (p.stage === 'install') {
    setStage('install');
    showProgress(true, true);
    $('progText').textContent = 'Устанавливаю…';
    $('progSize').textContent = 'обычно до минуты';
    setActions([]);
  }
};
hub.onProgress(onProgress);
window.dispatchProgress = location.hash === '#preview-progress' ? onProgress : null;

/* ── состояние ── */
const updateAvailable = () => S.det?.installed && S.rel && S.det.version && cmpSync(S.rel.version, S.det.version) > 0;
function cmpSync(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return Math.sign(d); }
  return 0;
}
const assetFor = (kind) => {
  if (!S.rel) return null;
  if (kind === 'hub-appimage') return S.rel.files.find((f) => /^MessangeGo-Hub-.*\.AppImage$/i.test(f.name));
  if (kind === 'hub-deb') return S.rel.files.find((f) => /^MessangeGo-Hub-.*\.deb$/i.test(f.name));
  const re = { win: /-Setup\.exe$/i, appimage: /\.AppImage$/i, deb: /\.deb$/i, flatpak: /\.flatpak$/i, android: /\.apk$/i, ios: /\.ipa$/i }[kind];
  return S.rel.files.find((f) => re.test(f.name) && !/Hub/i.test(f.name));
};

function chip(cls, icon, text) { return `<span class="chip ${cls}">${ms(icon)}${esc(text)}</span>`; }

function setActions(list) {
  $('actions').innerHTML = '';
  list.forEach((a, i) => {
    const b = document.createElement('button');
    b.className = 'btn enter ' + a.cls;
    b.style.animationDelay = i * 60 + 'ms';
    b.innerHTML = (a.icon ? ms(a.icon) : '') + esc(a.label);
    b.onclick = a.onClick;
    $('actions').append(b);
  });
}

function render() {
  const { info, rel, det } = S;
  const isLinux = info?.platform === 'linux';
  if (S.busy) return;
  if (det?.unsupported) {
    $('chips').innerHTML = '';
    $('status').textContent = 'Hub ставит MessangeGo на Windows и Linux. Для этой системы откройте сайт.';
    setActions([{ cls: 'filled big', icon: 'language', label: 'Открыть сайт', onClick: () => hub.open(info.site) }]);
    return;
  }
  // способ установки на Linux
  $('linuxSeg').classList.toggle('hidden', !isLinux);
  if (isLinux) {
    S.method = det?.installed ? (S.methodPicked || det.kind) : (S.methodPicked || info.settings.linuxMethod || 'appimage');
    $('linuxSeg').querySelectorAll('button').forEach((b) => {
      b.classList.toggle('on', b.dataset.m === S.method);
      b.setAttribute('aria-checked', b.dataset.m === S.method);
      b.disabled = det?.methods && !det.methods[b.dataset.m];
    });
  }
  // фишки
  let chips = '';
  if (det?.installed) chips += chip('ok', 'check_circle', det.version ? 'Установлена ' + det.version : 'Установлена');
  else if (det) chips += chip('', 'cloud_download', 'Не установлена');
  if (rel) chips += updateAvailable() ? chip('new', 'autorenew', 'Доступна ' + rel.version) : det?.installed ? chip('', 'verified', 'Последняя версия') : chip('', 'new_releases', 'Версия ' + rel.version);
  $('chips').innerHTML = chips;

  const asset = assetFor(isLinux ? S.method : 'win');
  const st = $('status'); st.classList.remove('err');
  if (!det || !rel) { st.textContent = S.error || 'Проверяю, что установлено…'; if (S.error) st.classList.add('err'); }
  if (S.error && !rel) {
    setActions([{ cls: 'filled big', icon: 'refresh', label: 'Повторить', onClick: refresh }]);
    if (det?.installed) $('actions').append(actionBtn('tonal', 'play_arrow', 'Открыть', openApp));
    return;
  }
  if (!det || !rel) { setActions([]); return; }

  if (!det.installed) {
    st.textContent = `MessangeGo ещё не установлен. Нажмите одну кнопку — Hub скачает${asset ? ' (' + mb(asset.size) + ')' : ''} и поставит версию ${rel.version}.`;
    setActions([{ cls: 'filled big', icon: 'download', label: 'Установить', onClick: () => install('install') }]);
  } else if (updateAvailable()) {
    st.textContent = `Вышла версия ${rel.version}. Обновление займёт около минуты, чаты и настройки сохранятся.` + (info.platform === 'win32' ? ' Открытый MessangeGo закроется на время обновления.' : '');
    setActions([
      { cls: 'filled big', icon: 'system_update_alt', label: 'Обновить', onClick: () => install('update') },
      { cls: 'tonal', icon: 'play_arrow', label: 'Открыть', onClick: openApp },
      { cls: 'text', icon: 'restart_alt', label: 'Переустановить', onClick: () => install('reinstall') },
    ]);
  } else {
    st.textContent = det.version ? 'У вас последняя версия. Можно запускать!' : 'MessangeGo установлен.';
    setActions([
      { cls: 'filled big', icon: 'rocket_launch', label: 'Открыть MessangeGo', onClick: openApp },
      { cls: 'outlined', icon: 'restart_alt', label: 'Переустановить', onClick: () => install('reinstall') },
    ]);
  }
}
function actionBtn(cls, icon, label, onClick) { const b = document.createElement('button'); b.className = 'btn ' + cls; b.innerHTML = ms(icon) + esc(label); b.onclick = onClick; return b; }

$('linuxSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.disabled || S.busy) return;
  S.methodPicked = b.dataset.m;
  hub.settings({ linuxMethod: b.dataset.m });
  render();
});

async function openApp() {
  try { await hub.launch(); toast('Запускаю MessangeGo…'); } catch (e) { toast(e.message); }
}

/* ── установка / обновление ── */
async function install(mode) {
  if (S.busy || !S.rel) return;
  cancelAuto();
  S.busy = true;
  setStage('busy', 0);
  showProgress(true);
  $('wavyFill').style.width = '0%';
  $('progText').textContent = 'Подключаюсь…'; $('progSize').textContent = '';
  $('status').classList.remove('err');
  $('status').textContent = mode === 'update' ? `Обновляю до ${S.rel.version}` : mode === 'reinstall' ? 'Переустанавливаю MessangeGo' : `Устанавливаю MessangeGo ${S.rel.version}`;
  setActions([{ cls: 'text', icon: 'close', label: 'Отменить', onClick: () => hub.cancel() }]);
  try {
    S.det = await hub.install(S.rel, S.method);
    S.busy = false;
    showProgress(false);
    setStage('done');
    confetti();
    const v = S.det.version || S.rel.version;
    toast(mode === 'update' ? `Готово! MessangeGo обновлён до ${v}` : `Готово! MessangeGo ${v} установлен`);
    $('status').textContent = 'Готово! ' + (S.info.settings.launchAfter ? 'Запускаю MessangeGo…' : 'Можно запускать.');
    if (S.info.settings.launchAfter) openApp();
    setTimeout(() => { setStage('idle'); render(); }, 2600);
    render();
    $('stage').classList.add('done');
  } catch (e) {
    S.busy = false;
    showProgress(false);
    setStage('idle');
    render();
    $('status').textContent = e.message;
    $('status').classList.add('err');
  }
}

/* ── автообновление ── */
function cancelAuto() { if (S.auto) { clearInterval(S.auto); S.auto = null; } }
function maybeAutoUpdate() {
  if (S.busy || S.auto || !S.info.settings.autoUpdate || !updateAvailable()) return;
  let left = 5;
  const tick = () => {
    $('status').textContent = `Вышла версия ${S.rel.version}. Автообновление начнётся через ${left} с…`;
    if (left-- <= 0) { cancelAuto(); install('update'); }
  };
  setActions([
    { cls: 'filled big', icon: 'system_update_alt', label: 'Обновить сейчас', onClick: () => { cancelAuto(); install('update'); } },
    { cls: 'text', icon: 'schedule', label: 'Не сейчас', onClick: () => { cancelAuto(); S.skipAuto = true; render(); } },
  ]);
  tick();
  S.auto = setInterval(tick, 1000);
}

/* ── телефоны ── */
function qrSvg(text) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path d="${d}" fill="#1D1B20"/></svg>`;
}
function renderPhones() {
  const apk = assetFor('android'), ipa = assetFor('ios');
  $('qrAndroid').innerHTML = qrSvg(apk ? apk.url : S.info.site);
  $('qrIos').innerHTML = qrSvg(S.info.site + '/#download');
  $('androidVer').textContent = apk ? `Версия ${S.rel.version} · ${mb(apk.size)}` : 'Файл для Android пока не выложен';
  $('iosVer').textContent = ipa ? `Версия ${S.rel.version} · ${mb(ipa.size)}` : 'Файл для iPhone пока не выложен';
  $('saveApk').disabled = !apk; $('saveIpa').disabled = !ipa;
  // Linux
  const ha = assetFor('hub-appimage'), hd = assetFor('hub-deb');
  $('linuxVer').textContent = ha || hd ? `Версия ${S.rel.version}` : 'Hub для Linux пока не выложен';
  $('szHubAppimage').textContent = ha ? 'Любой дистрибутив · ' + mb(ha.size) : 'Пока не выложен';
  $('szHubDeb').textContent = hd ? 'Ubuntu, Debian, Mint · ' + mb(hd.size) : 'Пока не выложен';
  document.querySelectorAll('#page-linux [data-save]').forEach((b) => { b.disabled = !assetFor(b.dataset.save); });
}
let phoneBtn = null;
function phoneProgress(p) {
  if (phoneBtn && p.total) phoneBtn.lastChild.textContent = `Скачиваю… ${Math.round((p.received / p.total) * 100)}%`;
}
async function savePhone(btn, kind, host = btn) {
  const a = assetFor(kind); if (!a || S.phoneBusy) return;
  S.phoneBusy = true; phoneBtn = btn;
  const label = btn.lastChild.textContent;
  host.disabled = true;
  try { await hub.save(a); toast('Сохранено в папку «Загрузки»'); }
  catch (e) { toast(e.message); }
  finally { btn.lastChild.textContent = label; host.disabled = false; S.phoneBusy = false; phoneBtn = null; }
}
$('saveApk').onclick = () => savePhone($('saveApk'), 'android');
$('saveIpa').onclick = () => savePhone($('saveIpa'), 'ios');
document.querySelectorAll('#page-linux [data-save]').forEach((b) => { b.onclick = () => savePhone(b.classList.contains('fmt') ? b.querySelector('b') : b, b.dataset.save, b); });

/* ── настройки ── */
function bindSwitch(el, key) {
  el.checked = S.info.settings[key] !== false && (key !== 'launchAfter' || !!S.info.settings[key]);
  el.onchange = async () => {
    S.info.settings = await hub.settings({ [key]: el.checked });
    syncSwitches();
    if (key === 'autoUpdate') { if (el.checked) { S.skipAuto = false; maybeAutoUpdate(); } else { cancelAuto(); render(); } }
  };
}
function syncSwitches() {
  $('autoUpdate').checked = $('autoUpdate2').checked = S.info.settings.autoUpdate !== false;
  $('launchAfter').checked = !!S.info.settings.launchAfter;
}
$('checkBtn').onclick = async () => { await refresh(); toast(updateAvailable() ? `Доступна версия ${S.rel.version}` : 'Обновлений нет — всё свежее'); };
$('hubUpdateBtn').onclick = async () => {
  $('hubUpdateBtn').disabled = true;
  try { await hub.selfUpdate(S.rel); } catch (e) { toast(e.message); $('hubUpdateBtn').disabled = false; }
};

/* ── загрузка данных ── */
async function refresh() {
  S.error = null;
  const [rel, det] = await Promise.allSettled([hub.release(), hub.detect()]);
  if (rel.status === 'fulfilled') S.rel = rel.value; else S.error = rel.reason.message;
  if (det.status === 'fulfilled') S.det = det.value;
  if (S.rel) {
    $('notesTitle').textContent = 'Что нового в ' + S.rel.version;
    $('notes').innerHTML = S.rel.notes?.length ? S.rel.notes.map((n, i) => `<li style="animation-delay:${i * 50}ms">${esc(n)}</li>`).join('') : '<li class="muted">Подробности — на сайте MessangeGo.</li>';
    renderPhones();
    const hubAsset = S.rel.files.find((f) => (S.info.platform === 'win32' ? /^MessangeGo-Hub-.*-Setup\.exe$/i : /^MessangeGo-Hub-.*\.AppImage$/i).test(f.name));
    $('hubBanner').classList.toggle('hidden', !(hubAsset && cmpSync(S.rel.version, S.info.hubVersion) > 0));
    $('hubBannerText').textContent = `Вышла новая версия Hub ${S.rel.version}`;
  } else if (S.error) $('notes').innerHTML = '<li class="muted">Нет связи — не получилось загрузить список изменений.</li>';
  render();
  if (!S.skipAuto) maybeAutoUpdate();
}

/* ── конфетти ── */
function confetti() {
  const cv = $('confetti'), ctx = cv.getContext('2d');
  cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio; ctx.scale(devicePixelRatio, devicePixelRatio);
  const r = $('stage').getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const colors = ['#D0BCFF', '#EFB8C8', '#81C995', '#FDD663', '#7DD3FC', '#EADDFF'];
  const parts = Array.from({ length: 140 }, () => {
    const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 9;
    return { x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 5, w: 6 + Math.random() * 7, h: 4 + Math.random() * 5, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: colors[(Math.random() * colors.length) | 0], round: Math.random() < 0.3 };
  });
  const t0 = performance.now();
  const frame = (t) => {
    const k = (t - t0) / 2200;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (k >= 1) return;
    for (const p of parts) {
      p.vy += 0.28; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.globalAlpha = 1 - k * k; ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.c;
      if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.h / 1.4, 0, 7); ctx.fill(); } else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

hub.onToast(toast);

(async () => {
  if (location.hash) document.querySelector(`[data-page="${location.hash.slice(1)}"]`)?.click();
  S.info = await hub.info();
  const isWin = S.info.platform === 'win32', isLinux = S.info.platform === 'linux';
  if (isLinux) $('linuxRail').classList.add('hidden'); // на Linux всё уже на первой вкладке
  $('pcIcon').textContent = isWin ? 'desktop_windows' : isLinux ? 'terminal' : 'computer';
  $('osLine').textContent = isWin ? 'Windows' : isLinux ? 'Linux' : 'Компьютер';
  $('hubVer').textContent = 'Версия ' + S.info.hubVersion;
  $('siteText').textContent = S.info.site.replace('https://', '');
  bindSwitch($('autoUpdate'), 'autoUpdate'); bindSwitch($('autoUpdate2'), 'autoUpdate'); bindSwitch($('launchAfter'), 'launchAfter');
  syncSwitches();
  setStage('idle');
  await refresh();
  setInterval(() => { if (!S.busy && !S.auto) refresh(); }, 30 * 60 * 1000);
})();

// предпросмотр анимации для разработки: hub#preview-progress
if (location.hash === '#preview-progress') setTimeout(() => {
  S.busy = true; S.rel = S.rel || { version: '1.5.0', files: [] };
  $('status').textContent = 'Обновляю до 1.5.0';
  setActions([{ cls: 'text', icon: 'close', label: 'Отменить', onClick: () => {} }]);
  let r = 0; const total = 143 * 1048576;
  const t = setInterval(() => { r = Math.min(total, r + total / 40); window.dispatchProgress?.({ stage: 'download', received: r, total, speed: 9.4 * 1048576 }); if (r >= total) clearInterval(t); }, 100);
}, 2500);
