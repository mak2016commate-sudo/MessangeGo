# Коды на почту через свой Gmail (бесплатно, без телефона и домена)

Письма с кодами отправляет маленький скрипт Google от имени вашего Gmail (до 100 писем в день).

1. Откройте **script.google.com** под своим Gmail → **Новый проект**.
2. Сотрите всё в редакторе и вставьте код ниже. В строке `SECRET` придумайте длинное секретное слово.
3. Нажмите 💾 **Сохранить**, затем выберите функцию `test` → **Выполнить** → **Проверить разрешения** →
   ваш аккаунт → **Дополнительно** → **Перейти к проекту** → **Разрешить**. На вашу почту придёт письмо «проверка».
4. **Начать развертывание → Новое развертывание** → ⚙ **Веб-приложение**:
   «Запуск от имени» — **Я**, «У кого есть доступ» — **Все** → **Начать развертывание** → скопируйте **URL веб-приложения**.
5. На Render (сервис messangego → **Environment**) добавьте:
   - `MAIL_WEBHOOK_URL` — URL веб-приложения (заканчивается на `/exec`);
   - `MAIL_WEBHOOK_SECRET` — то же секретное слово, что в скрипте.

```js
// MessangeGo — отправка писем с кодами через ваш Gmail
const SECRET = 'ПРИДУМАЙТЕ-ДЛИННОЕ-СЕКРЕТНОЕ-СЛОВО';

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.secret !== SECRET) return out({ ok: false, error: 'Неверный секрет' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.to || '')) return out({ ok: false, error: 'Некорректный адрес' });
    MailApp.sendEmail({ to: d.to, subject: String(d.subject).slice(0, 200), body: d.text, htmlBody: d.html, name: 'MessangeGo' });
    return out({ ok: true, left: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

function doGet() { return out({ ok: true, app: 'MessangeGo mail', left: MailApp.getRemainingDailyQuota() }); }
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function test() { MailApp.sendEmail(Session.getActiveUser().getEmail(), 'MessangeGo: проверка', 'Скрипт работает, письма с кодами будут уходить.'); }
```
