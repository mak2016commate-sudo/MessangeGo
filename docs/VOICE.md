# Голосовой эфир в любой сети (ретранслятор TURN)

Звук в эфире идёт напрямую между устройствами. В большинстве сетей это работает само, но у части
мобильных операторов и в «строгих» сетях прямое соединение невозможно — тогда нужен ретранслятор
(TURN): он пересылает звук.

## Настройка: ExpressTURN (бесплатно, 1 ТБ в месяц, без карты) — ~5 минут

1. Зарегистрируйтесь на **expressturn.com** (Sign up).
2. В личном кабинете найдите данные TURN-сервера: **адрес** (вида `relay1.expressturn.com:3478`),
   **Username** и **Password**. Пароль никому не присылайте.
3. На **render.com** → сервис **messangego** → **Environment** → **Add Environment Variable**:
   - `TURN_URLS` = `turn:АДРЕС,turn:АДРЕС?transport=tcp`
     (например `turn:relay1.expressturn.com:3478,turn:relay1.expressturn.com:3478?transport=tcp`)
   - `TURN_USERNAME` = Username
   - `TURN_CREDENTIAL` = Password
4. **Save Changes**, затем **Manual Deploy → Deploy latest commit**.

Проверка: `https://<ваш-сервер>/api/health` покажет `"voiceRelay":"static"`.

## Cloudflare TURN (1000 ГБ бесплатно, но нужна привязка карты)

Переменные `CLOUDFLARE_TURN_KEY_ID` и `CLOUDFLARE_TURN_API_TOKEN` (Realtime → TURN Server → Create).
Сервер сам получает у Cloudflare временные пароли на сутки.

## Другой TURN

Подойдёт любой (coturn, Metered и др.) — те же переменные `TURN_URLS` (через запятую,
например `turn:turn.example.com:3478,turns:turn.example.com:5349`), `TURN_USERNAME`, `TURN_CREDENTIAL`.
