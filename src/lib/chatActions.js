// Действия с человеком и личным чатом: архив, удалить чат, чёрный список, подарить Plus.
// Возвращает пункты для меню (useMenu.open) — одно и то же в списке чатов, в шапке чата и в профиле.
import { rpc, http } from './api.js';
import { useStore } from './store.js';
import { PLUS_PRICE } from '../components/plus.jsx';

const err = (e) => useStore.getState().snack(e.message);

/** Отправить подарок. У владельца сервер включает Plus сразу и бесплатно, у остальных — открывается оплата. */
export async function sendGift(username) {
  const s = useStore.getState();
  const r = await http('/api/plus/web/checkout', { method: 'POST', body: { username } });
  if (r.gifted) { s.snack(`Подарок отправлен — у @${r.username} Plus на 30 дней 🎁`, { icon: 'redeem' }); return; }
  window.open(r.url, '_blank');
  s.snack(r.code ? `Код подарка: ${r.code} — впишите его в сообщение к оплате` : 'Страница оплаты открыта', { icon: 'redeem' });
}

export function giftPlus(userId) {
  const s = useStore.getState();
  const u = s.users[userId];
  if (!u) return;
  const free = !!s.me?.freeGifts;
  s.openDialog('confirm', {
    title: `Подарить Plus пользователю @${u.username}?`,
    text: free
      ? `MessangeGo Plus на 30 дней включится у @${u.username} сразу. Для вас это бесплатно.`
      : `MessangeGo Plus на 30 дней за ${PLUS_PRICE} ₽ для @${u.username}. Откроется страница оплаты с кодом — впишите его в сообщение к оплате, и подписка включится у получателя сама.`,
    confirm: free ? 'Подарить' : 'Перейти к оплате', icon: 'redeem',
    onConfirm: () => sendGift(u.username).catch(err),
  });
}

export function toggleBlock(userId) {
  const s = useStore.getState();
  const u = s.users[userId];
  if (s.blocked[userId]) {
    rpc('user:block', { userId, blocked: false }).then(() => s.snack(`${u?.displayName || 'Человек'} разблокирован`, { icon: 'lock_open' })).catch(err);
    return;
  }
  s.openDialog('confirm', {
    title: `Заблокировать ${u?.displayName || 'человека'}?`,
    text: 'Этот человек не сможет писать и звонить вам и добавлять вас в контакты, а из ваших контактов пропадёт. Разблокировать можно в любой момент.',
    confirm: 'Заблокировать', danger: true, icon: 'block',
    onConfirm: () => rpc('user:block', { userId, blocked: true }).then(() => s.snack(`${u?.displayName || 'Человек'} заблокирован`, { icon: 'block' })).catch(err),
  });
}

export function deleteDm(dm) {
  const s = useStore.getState();
  const u = s.users[dm.recipients?.[0]];
  s.openDialog('confirm', {
    title: 'Удалить чат?',
    text: `Переписка с ${u?.displayName || 'собеседником'} пропадёт у вас. У собеседника она останется. Если собеседник напишет снова — чат появится заново.`,
    confirm: 'Удалить', danger: true, icon: 'delete',
    onConfirm: () => rpc('dm:delete', { channelId: dm.id }).then(() => s.snack('Чат удалён', { icon: 'delete' })).catch(err),
  });
}

export function archiveDm(dm, archived = !dm.archived) {
  const s = useStore.getState();
  rpc('dm:archive', { channelId: dm.id, archived })
    .then(() => s.snack(archived ? 'Чат в архиве' : 'Чат возвращён из архива', { icon: archived ? 'archive' : 'unarchive' }))
    .catch(err);
}

/** Пункты меню для человека; dm — личный чат с ним (если есть) */
export function personActions(userId, dm) {
  const s = useStore.getState();
  if (!userId || userId === s.me?.id) return [];
  const isBlocked = !!s.blocked[userId];
  return [
    dm && pinItem(dm),
    dm && { icon: dm.archived ? 'unarchive' : 'archive', label: dm.archived ? 'Вернуть из архива' : 'В архив', onClick: () => archiveDm(dm) },
    { icon: 'redeem', label: 'Подарить Plus', onClick: () => giftPlus(userId) },
    'sep',
    { icon: isBlocked ? 'lock_open' : 'block', label: isBlocked ? 'Разблокировать' : 'Заблокировать', danger: !isBlocked, onClick: () => toggleBlock(userId) },
    dm && { icon: 'delete', label: 'Удалить чат', danger: true, onClick: () => deleteDm(dm) },
  ];
}

/** Закрепить чат или канал вверху списка */
export function pinChat(ch, pinned = !ch.pinned) {
  const s = useStore.getState();
  rpc('chat:pin', { channelId: ch.id, pinned })
    .then(() => s.snack(pinned ? 'Закреплено вверху списка' : 'Откреплено', { icon: pinned ? 'keep' : 'keep_off' }))
    .catch(err);
}
const pinItem = (ch) => ({ icon: ch.pinned ? 'keep_off' : 'keep', label: ch.pinned ? 'Открепить' : 'Закрепить', onClick: () => pinChat(ch) });

/** Пункты меню канала MessangeGo */
export function channelActions(ch) {
  const s = useStore.getState();
  const admin = ch.role === 'owner' || ch.role === 'admin';
  return [
    pinItem(ch),
    { icon: 'link', label: 'Копировать ссылку @' + ch.handle, onClick: () => { navigator.clipboard.writeText('@' + ch.handle); s.snack('Ссылка скопирована', { icon: 'link' }); } },
    admin && { icon: 'edit', label: 'Настройки канала', onClick: () => s.openDialog('channel-bc', { channel: ch }) },
    'sep',
    ch.role === 'owner'
      ? { icon: 'delete', label: 'Удалить канал', danger: true, onClick: () => s.openDialog('confirm', { title: `Удалить канал «${ch.name}»?`, text: 'Все посты пропадут у всех подписчиков. Это нельзя отменить.', confirm: 'Удалить канал', danger: true, icon: 'delete', onConfirm: () => rpc('bc:delete', { channelId: ch.id }).catch(err) }) }
      : { icon: 'logout', label: 'Отписаться', danger: true, onClick: () => s.openDialog('confirm', { title: `Отписаться от «${ch.name}»?`, text: 'Канал пропадёт из списка. Подписаться снова можно через поиск.', confirm: 'Отписаться', danger: true, icon: 'logout', onConfirm: () => rpc('bc:leave', { channelId: ch.id }).catch(err) }) },
  ];
}
