/* Серверы для голосового эфира (WebRTC).
   STUN помогает устройствам найти друг друга напрямую — этого хватает в большинстве сетей.
   TURN (ретранслятор) пересылает звук, когда прямое соединение невозможно: у части мобильных
   операторов, в корпоративных и «строгих» сетях. Без него в таких сетях в эфире друг друга не слышно.

   Настройка через переменные окружения (на Render — Environment):
   - любой TURN, например ExpressTURN (1 ТБ в месяц бесплатно, без карты): TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL;
   - Cloudflare TURN (1000 ГБ бесплатно, нужна карта): CLOUDFLARE_TURN_KEY_ID и CLOUDFLARE_TURN_API_TOKEN —
     сервер сам получает временные пароли и обновляет их. */

const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

export function createIceProvider({ env = process.env, log = console.log } = {}) {
  const cfKey = env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const cfToken = env.CLOUDFLARE_TURN_API_TOKEN?.trim();
  // адрес можно вписать и без «turn:» — добавим сами
  const staticUrls = (env.TURN_URLS || '').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean).map((u) => (/^(turns?|stun):/i.test(u) ? u : 'turn:' + u));
  const staticTurn = staticUrls.length ? [{ urls: staticUrls, username: env.TURN_USERNAME || '', credential: env.TURN_CREDENTIAL || '' }] : [];
  const apiBase = env.CLOUDFLARE_TURN_API_BASE || 'https://rtc.live.cloudflare.com';
  const TTL = 24 * 3600; // пароли Cloudflare живут сутки, обновляем каждые 12 часов
  let cache = null; // { servers, until }
  let loading = null;

  async function fromCloudflare() {
    const r = await fetch(`${apiBase}/v1/turn/keys/${encodeURIComponent(cfKey)}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + cfToken, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: TTL }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`Cloudflare TURN: ${r.status} ${(await r.text()).slice(0, 150)}`);
    const j = await r.json();
    const list = Array.isArray(j.iceServers) ? j.iceServers : j.iceServers ? [j.iceServers] : [];
    // порт 53 часто закрыт в браузерах — убираем такие адреса
    const servers = list.map((s) => ({ ...s, urls: [].concat(s.urls).filter((u) => !/:53(\?|$)/.test(u)) })).filter((s) => s.urls.length);
    if (!servers.some((s) => s.urls.some((u) => u.startsWith('turn')))) throw new Error('Cloudflare TURN: в ответе нет адресов TURN');
    return servers;
  }

  return {
    mode: cfKey && cfToken ? 'cloudflare' : staticTurn.length ? 'static' : 'stun',
    /** Список iceServers для RTCPeerConnection. Если ретранслятор недоступен — только STUN (эфир не ломается). */
    async get() {
      if (staticTurn.length) return [...STUN, ...staticTurn];
      if (!(cfKey && cfToken)) return STUN;
      if (cache && cache.until > Date.now()) return cache.servers;
      loading ||= fromCloudflare()
        .then((servers) => { cache = { servers: [...STUN, ...servers], until: Date.now() + (TTL / 2) * 1000 }; return cache.servers; })
        .catch((e) => { log('[ice]', e.message); return cache?.servers || STUN; })
        .finally(() => { loading = null; });
      return loading;
    },
  };
}
