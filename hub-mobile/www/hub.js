// MessangeGo Hub для телефона: Android — ставит и обновляет MessangeGo сам, iPhone — скачивает .ipa и подсказывает шаги
(() => {
  const SITE = 'https://mak2016commate-sudo.github.io/MessangeGo';
  const SERVER = 'https://messangego.onrender.com'; // отдаёт iPhone подписанный файл для установки
  const GH_API = 'https://api.github.com/repos/mak2016commate-sudo/MessangeGo/releases/latest';
  const $ = (id) => document.getElementById(id);
  const Cap = window.Capacitor;
  const platform = Cap?.getPlatform?.() || 'web';
  const Hub = Cap?.Plugins?.Hub || (Cap?.isNativePlatform?.() ? Cap?.registerPlugin?.('Hub') : null);
  const isAndroid = platform === 'android' && !!Hub;
  const isIOS = platform === 'ios';
  const iosNative = isIOS && !!Hub;

  let rel = null;        // последний выпуск
  let info = null;       // что стоит на телефоне
  let busy = false;
  let readyApk = null;   // скачанный файл, ждёт разрешения на установку
  let readyIpa = null;   // скачанный .ipa для приложения подписи
  let cert = null;       // сертификат человека на iPhone

  const toast = (t) => { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), Math.max(3200, t.length * 75)); };
  const fmt = (b) => (b / 1048576).toFixed(1).replace('.', ',') + ' МБ';
  const cmp = (a, b) => {
    const pa = String(a || '0').split('.').map((x) => parseInt(x, 10) || 0), pb = String(b || '0').split('.').map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    return 0;
  };
  const openUrl = (url) => (Hub ? Hub.open({ url }) : window.open(url, '_blank'));
  const ring = (p) => { $('ring').style.strokeDashoffset = String(339.3 * (1 - Math.max(0, Math.min(1, p)))); };
  const spin = (on) => $('ring').closest('.ring-wrap').classList.toggle('spin', on);

  async function getJson(url) {
    const r = await fetch(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  function parseNotes(md, version) {
    const out = []; let on = false;
    for (const l of String(md).split(/\r?\n/)) {
      if (/^#+\s/.test(l)) { if (on) break; on = /что нового/i.test(l) && (!version || l.includes(version)); continue; }
      if (!on) continue;
      if (/^---/.test(l)) break;
      let t = /^\s*[-*]\s+/.test(l) ? l.replace(/^\s*[-*]\s+/, '') : /^\*\*/.test(l) ? l : null;
      if (!t) continue;
      t = t.replace(/^\*\*(.+?)[.:]?\*\*\s*/, '$1 — ').replace(/\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
      out.push(t.length > 120 ? t.slice(0, 117).replace(/\s\S*$/, '') + '…' : t);
    }
    return out.slice(0, 8);
  }
  async function getRelease() {
    let r = null, notes = '';
    try { const j = await getJson(SITE + '/release.json'); if (j.version && j.files?.length) r = { version: j.version, files: j.files }; } catch { /* спросим GitHub */ }
    try {
      const g = await getJson(GH_API);
      notes = g.body || '';
      if (!r) r = { version: String(g.tag_name || '').replace(/^v/, ''), files: (g.assets || []).map((a) => ({ name: a.name, size: a.size, url: a.browser_download_url })) };
    } catch { /* без заметок */ }
    if (!r) throw new Error('Нет связи с сайтом');
    return { ...r, notes: parseNotes(notes, r.version) };
  }
  // файл самого MessangeGo (не Hub)
  const asset = (re) => rel?.files.find((f) => re.test(f.name) && !/Hub/i.test(f.name));

  function chips(list) {
    $('chips').innerHTML = list.map(([ic, t, ok]) => `<span class="chip${ok ? ' ok' : ''}"><span class="ms">${ic}</span>${t}</span>`).join('');
  }
  function setMain(ic, text, enabled = true) {
    $('mainIc').textContent = ic; $('mainText').textContent = text; $('main').disabled = !enabled;
  }
  function showNotes() {
    if (!rel?.notes?.length) return $('notesCard').classList.add('hidden');
    $('notesTitle').textContent = 'Что нового в ' + rel.version;
    $('notes').innerHTML = rel.notes.map((n) => `<li>${n.replace(/</g, '&lt;')}</li>`).join('');
    $('notesCard').classList.remove('hidden');
  }

  function render() {
    if (busy) return;
    spin(false);
    $('bar').classList.add('hidden'); $('barText').classList.add('hidden'); $('cancel').classList.add('hidden');
    if (!rel) return;
    showNotes();
    if (isIOS) {
      const f = asset(/\.ipa$/i);
      ring(1);
      const inst = !!info?.installed;
      const has = !!cert?.has;
      $('title').textContent = inst ? 'MessangeGo ' + rel.version : 'MessangeGo не установлен';
      $('status').textContent = !iosNative ? 'Откройте эту страницу в приложении MessangeGo Hub.'
        : has ? (inst ? 'Hub скачает новую версию, подпишет её вашим сертификатом и поставит.' : 'Hub скачает MessangeGo, подпишет вашим сертификатом и поставит на iPhone.')
        : 'Сначала добавьте свой сертификат ниже — и Hub сам подпишет и поставит MessangeGo.';
      chips((inst ? [['check_circle', 'Установлен', true]] : []).concat([['new_releases', 'Последняя ' + rel.version, true]], f?.size ? [['download', fmt(f.size)]] : []));
      if (!has) setMain('verified_user', 'Добавить сертификат', iosNative);
      else setMain(inst ? 'system_update' : 'download', inst ? 'Обновить до ' + rel.version : 'Установить', !!f);
      $('open').classList.toggle('hidden', !inst);
      $('iosHow').classList.remove('hidden');
      renderCert();
      return;
    }
    const f = asset(/\.apk$/i);
    const latest = rel.version;
    const inst = info?.installed ? info.version : null;
    ring(inst ? 1 : 0);
    const list = [['new_releases', 'Последняя ' + latest, true]];
    if (inst) list.unshift(['check_circle', 'Установлена ' + inst, true]);
    if (f?.size) list.push(['download', fmt(f.size)]);
    chips(list);
    $('open').classList.toggle('hidden', !inst);
    if (!inst) {
      $('title').textContent = 'MessangeGo не установлен';
      $('status').textContent = 'Нажмите «Установить» — Hub скачает приложение и откроет установку.';
      setMain('download', 'Установить', !!f);
    } else if (cmp(latest, inst) > 0) {
      $('title').textContent = 'Есть обновление';
      $('status').textContent = `Вышла версия ${latest}. Чаты и вход сохранятся.`;
      setMain('system_update', 'Обновить до ' + latest, !!f);
    } else {
      $('title').textContent = 'Всё обновлено';
      $('status').textContent = 'У вас последняя версия MessangeGo.';
      setMain('replay', 'Переустановить', !!f);
    }
  }

  async function refresh(quiet) {
    if (busy) return;
    if (!quiet) { spin(true); ring(0); $('title').textContent = 'Проверяю…'; $('status').textContent = 'Узнаю последнюю версию MessangeGo'; setMain('hourglass', 'Подождите', false); }
    try {
      if (Hub) info = await Hub.info();
      // сертификат и новую версию проверяем одновременно, чтобы не ждать дважды
      const [c, r] = await Promise.all([iosNative ? Hub.certInfo().catch(() => ({ has: false })) : null, getRelease()]);
      cert = c; rel = r;
      render();
    } catch (e) {
      spin(false);
      $('title').textContent = 'Нет связи';
      $('status').textContent = 'Проверьте интернет и нажмите «Проверить снова».';
      setMain('refresh', 'Проверить снова');
      rel = null;
    }
  }

  async function installAndroid() {
    const f = asset(/\.apk$/i);
    if (!f) return;
    if (readyApk?.name === f.name) return runInstaller();
    const r = await fetchFile(f);
    if (!r) return;
    readyApk = { name: f.name, path: r.path };
    await runInstaller();
  }
  async function ipaFile() {
    const f = asset(/\.ipa$/i);
    if (!f) return null;
    if (readyIpa?.name !== f.name) {
      const r = await fetchFile(f);
      if (!r) return null;
      readyIpa = { name: f.name, path: r.path };
    }
    return readyIpa;
  }
  const STAGES = {
    unzip: ['Подписываю…', 'Распаковываю MessangeGo.', 0.25],
    sign: ['Подписываю…', 'Ставлю подпись вашим сертификатом.', 0.5],
    zip: ['Подписываю…', 'Собираю подписанный файл.', 0.7],
    upload: ['Готовлю установку…', 'Отправляю файл для установки. Если сервер спал, это займёт до минуты.', 0.85],
    install: ['Подтвердите установку', 'iPhone спросит «Установить MessangeGo?» — нажмите «Установить». Приложение появится на экране «Домой».', 1],
  };
  async function installIOS() {
    if (!cert?.has) { $('certCard').scrollIntoView({ behavior: 'smooth' }); showCertForm(true); return; }
    const file = await ipaFile();
    if (!file) return;
    busy = true; spin(true);
    $('main').disabled = true;
    $('bar').classList.remove('hidden'); $('barText').classList.add('hidden');
    const sub = await Hub.addListener('stage', ({ stage }) => {
      const st = STAGES[stage]; if (!st) return;
      $('title').textContent = st[0]; $('status').textContent = st[1];
      $('barFill').style.width = st[2] * 100 + '%';
      setMain(stage === 'install' ? 'install_mobile' : 'hourglass', stage === 'install' ? 'Ставится…' : 'Подождите', false);
    });
    try {
      await Hub.signInstall({ path: file.path, server: SERVER });
      busy = false; spin(false); ring(1);
      $('title').textContent = STAGES.install[0]; $('status').textContent = STAGES.install[1];
      setMain('replay', 'Установить ещё раз');
      $('bar').classList.add('hidden');
    } catch (e) {
      busy = false;
      toast(e?.message || 'Не получилось');
      render();
    } finally { busy = false; sub?.remove?.(); }
  }
  async function shareToSigner() {
    const file = await ipaFile();
    if (!file) return;
    render();
    try { await Hub.share({ path: file.path }); }
    catch (e) { readyIpa = null; toast(e?.message || 'Не получилось открыть «Поделиться»'); render(); }
  }

  /* ── сертификат ── */
  const picked = { p12: null, provision: null };
  function showCertForm(on) { $('certForm').classList.toggle('hidden', !on); $('certHave').classList.toggle('hidden', on); }
  function renderCert() {
    if (!iosNative) return;
    $('certCard').classList.remove('hidden');
    if (!cert?.has) { showCertForm(true); return; }
    if (!$('certForm').classList.contains('hidden') && $('certForm').dataset.replace === '1') return;
    showCertForm(false);
    $('certName').textContent = cert.name || 'Сертификат';
    $('certTeam').textContent = cert.team || '';
    const list = [];
    if (cert.expires) {
      const d = new Date(cert.expires); const days = Math.ceil((d - Date.now()) / 864e5);
      list.push([days > 0 ? 'event' : 'event_busy', days > 0 ? 'До ' + d.toLocaleDateString('ru-RU') : 'Срок закончился', days > 7]);
    }
    if (cert.checked) list.push(cert.revoked ? ['gpp_bad', 'Отозван Apple', false] : ['verified', 'Действует', true]);
    if (cert.problem) list.push(['error', cert.problem, false]);
    $('certChips').innerHTML = list.map(([ic, t, ok]) => `<span class="chip${ok ? ' ok' : cert.revoked && ic === 'gpp_bad' ? ' bad' : ''}"><span class="ms">${ic}</span>${t}</span>`).join('');
  }
  const readB64 = (file) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => rej(new Error('Не удалось прочитать файл'));
    r.readAsDataURL(file);
  });
  function bindPick(input, key, label, box, ext) {
    $(input).addEventListener('change', (e) => {
      const file = e.target.files?.[0]; if (!file) return;
      if (!file.name.toLowerCase().endsWith(ext)) { toast('Нужен файл ' + ext); e.target.value = ''; return; }
      picked[key] = file; $(label).textContent = file.name + ' · ' + (file.size / 1024).toFixed(0) + ' КБ'; $(box).classList.add('ok');
    });
  }
  bindPick('p12File', 'p12', 'p12Name', 'pickP12', '.p12');
  bindPick('provFile', 'provision', 'provName', 'pickProv', '.mobileprovision');
  $('passEye').addEventListener('click', () => { const i = $('certPass'); i.type = i.type === 'password' ? 'text' : 'password'; $('passEye').firstChild.textContent = i.type === 'password' ? 'visibility' : 'visibility_off'; });
  $('certSave').addEventListener('click', async () => {
    if (!picked.p12) return toast('Выберите сертификат .p12');
    if (!picked.provision) return toast('Выберите профиль .mobileprovision');
    const btn = $('certSave'); btn.disabled = true; btn.lastChild.textContent = 'Проверяю…';
    try {
      cert = await Hub.certSave({ p12: await readB64(picked.p12), provision: await readB64(picked.provision), password: $('certPass').value });
      $('certPass').value = ''; $('certForm').dataset.replace = '';
      toast(cert.revoked ? 'Сертификат сохранён, но Apple его отозвал — установка может не пройти' : 'Сертификат сохранён ✓');
      render();
    } catch (e) { toast(e?.message || 'Не получилось сохранить'); }
    finally { btn.disabled = false; btn.lastChild.textContent = 'Сохранить сертификат'; }
  });
  $('certReplace').addEventListener('click', () => { $('certForm').dataset.replace = '1'; showCertForm(true); });
  $('certDelete').addEventListener('click', async () => {
    if (!confirm('Удалить сертификат из Hub?')) return;
    await Hub.certRemove(); cert = { has: false }; toast('Сертификат удалён'); render();
  });
  $('shareOther').addEventListener('click', () => { if (iosNative) shareToSigner(); });

  // скачивание внутри Hub с кольцом и полоской; null — если не вышло
  async function fetchFile(f) {
    busy = true;
    $('main').disabled = true; $('cancel').classList.remove('hidden');
    $('bar').classList.remove('hidden'); $('barText').classList.remove('hidden');
    $('title').textContent = 'Скачиваю ' + rel.version;
    $('status').textContent = 'Не закрывайте Hub, это займёт минуту.';
    setMain('downloading', 'Скачивается…', false);
    const t0 = Date.now();
    const sub = await Hub.addListener('progress', ({ received, total }) => {
      const tot = total > 0 ? total : f.size || 1;
      const p = received / tot;
      ring(p); $('barFill').style.width = (p * 100).toFixed(1) + '%';
      const speed = received / Math.max(0.5, (Date.now() - t0) / 1000);
      $('barText').textContent = `${fmt(received)} из ${fmt(tot)} · ${fmt(speed)}/с`;
    });
    try {
      const r = await Hub.download({ url: f.url, name: f.name });
      ring(1); $('barFill').style.width = '100%';
      busy = false;
      return r;
    } catch (e) {
      busy = false;
      toast(e?.message?.includes('отменена') ? 'Загрузка отменена' : 'Не получилось скачать: ' + (e?.message || 'ошибка'));
      render();
      return null;
    } finally {
      busy = false;
      sub?.remove?.();
      $('cancel').classList.add('hidden');
    }
  }
  async function runInstaller() {
    try {
      await Hub.install({ path: readyApk.path });
      $('title').textContent = 'Подтвердите установку';
      $('status').textContent = 'Android покажет окно — нажмите «Установить» (или «Обновить»).';
      setMain('install_mobile', 'Открыть установку ещё раз');
    } catch (e) {
      if (String(e?.message).includes('PERMISSION')) {
        $('title').textContent = 'Нужно одно разрешение';
        $('status').textContent = 'Включите «Разрешить установку из этого источника» для MessangeGo Hub и вернитесь сюда.';
        setMain('install_mobile', 'Продолжить установку');
      } else toast('Не открылась установка: ' + (e?.message || 'ошибка'));
    }
  }

  $('main').addEventListener('click', () => {
    if (!rel) return refresh();
    if (iosNative) return installIOS();
    if (isIOS) { const f = asset(/\.ipa$/i); if (f) openUrl(f.url); return; }
    if (isAndroid) return installAndroid();
    const f = asset(/\.apk$/i); if (f) openUrl(f.url);
  });
  $('cancel').addEventListener('click', () => Hub?.cancel());
  $('open').addEventListener('click', async () => {
    if (isIOS && !Hub) { location.href = 'messangego://'; return; }
    try { await Hub.launch(); } catch (e) { toast(e?.message || 'Не получилось открыть'); }
  });
  $('refresh').addEventListener('click', () => { readyApk = null; readyIpa = null; refresh(); });
  document.querySelectorAll('[data-url]').forEach((b) => b.addEventListener('click', () => openUrl(b.dataset.url)));

  // вернулись в Hub (после окна установки или настроек) — проверяем снова
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || busy || !Hub) return;
    if (isIOS) { info = await Hub.info().catch(() => info); render(); return; }
    const before = info?.version;
    info = await Hub.info().catch(() => info);
    if (readyApk && info?.installed && info.version !== before && rel && cmp(info.version, rel.version) >= 0) {
      readyApk = null; toast('MessangeGo ' + info.version + ' установлен 🎉');
    }
    if (readyApk && $('title').textContent === 'Нужно одно разрешение' && info?.canInstall) return runInstaller();
    if (!readyApk) render();
  });

  if (Hub) Hub.info().then((i) => { $('hubVer').textContent = 'MessangeGo Hub ' + i.hubVersion; }).catch(() => {});
  else $('hubVer').textContent = 'MessangeGo Hub';
  refresh();
  setInterval(() => refresh(true), 30 * 60 * 1000);
})();
