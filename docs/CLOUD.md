# Бесплатный облачный сервер MessangeGo

Сервер работает на **Render** (бесплатно, без карты), а база и файлы хранятся в **Supabase Storage**
(тоже бесплатно, без карты): у бесплатного Render диск временный и стирается при каждом засыпании.

## 1. Supabase — хранилище данных
1. supabase.com → **Start your project** → **Continue with GitHub**.
2. **New project**: имя `MessangeGo`, регион **Central EU (Frankfurt)**, пароль — **Generate a password**. **Create new project**.
3. **Project Settings → Data API** — скопируйте **Project URL** (вида `https://xxxx.supabase.co`).
4. **Project Settings → API Keys** — скопируйте **secret** ключ (`sb_secret_…`; в старых проектах — `service_role`).
   Этот ключ никому не отправляйте.

## 2. Render — сервер
1. render.com → **Get Started** → **GitHub**.
2. **New → Blueprint** → выберите репозиторий `MessangeGo` → **Connect**.
3. Вставьте `SUPABASE_URL` (Project URL) и `SUPABASE_KEY` (secret ключ) → **Deploy Blueprint**.
4. Через 3–5 минут сервер доступен по адресу вида `https://messangego.onrender.com`.

## Что важно знать
- Бесплатный Render засыпает через 15 минут без посетителей; первое подключение после сна — до минуты.
- Supabase ставит бесплатный проект на паузу после недели без активности: тогда зайдите на supabase.com
  и нажмите **Restore project**.
- Коды на почту — через свой Gmail, см. docs/GMAIL.md.
- Коды входа: пока SMS-сервис не подключён, сервер работает в тестовом режиме — код показывается в приложении.

## Коды на номер телефона через Telegram (бесплатно)
1. В Telegram откройте **@BotFather** → `/newbot` → имя `MessangeGo` → адрес бота, например `MessangeGoCodeBot`.
2. Скопируйте токен (вида `123456:ABC…`) и добавьте его на Render в **Environment**: `TELEGRAM_BOT_TOKEN`.
3. После перезапуска сервер сам подключит бота. В приложении после ввода номера появится кнопка
   «Открыть Telegram»: бот попросит поделиться номером и пришлёт код. В следующий раз код придёт сразу.
