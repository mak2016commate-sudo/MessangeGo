# Голосовой эфир в любой сети (ретранслятор Cloudflare TURN)

Звук в эфире идёт напрямую между устройствами. В большинстве сетей это работает само, но у части
мобильных операторов и в «строгих» сетях прямое соединение невозможно — тогда нужен ретранслятор
(TURN): он пересылает звук. Cloudflare даёт **1000 ГБ в месяц бесплатно** — это тысячи часов разговоров.

## Настройка (один раз, ~5 минут)

1. Зарегистрируйтесь на **dash.cloudflare.com** (бесплатно).
2. Слева откройте **Realtime** (или «Calls») → **TURN Server** → **Create**.
   Название — любое, например `messangego`.
3. Cloudflare покажет два значения: **Turn Token ID** и **API Token**. API Token показывается
   только один раз — сразу скопируйте его.
4. На **render.com** → сервис **messangego** → **Environment** → **Add Environment Variable**:
   - `CLOUDFLARE_TURN_KEY_ID` = Turn Token ID
   - `CLOUDFLARE_TURN_API_TOKEN` = API Token
5. **Save Changes** — сервер перезапустится сам.

Проверка: адрес `https://<ваш-сервер>/api/health` покажет `"voiceRelay":"cloudflare"`.

Сервер сам получает временные пароли ретранслятора (на сутки) и раздаёт их приложениям при входе
в эфир — сам токен никуда не уходит. Если Cloudflare недоступен, эфир продолжит работать как раньше
(напрямую).

## Свой TURN вместо Cloudflare

Подойдёт любой (coturn, Metered и др.): переменные `TURN_URLS` (через запятую,
например `turn:turn.example.com:3478,turns:turn.example.com:5349`), `TURN_USERNAME`, `TURN_CREDENTIAL`.
