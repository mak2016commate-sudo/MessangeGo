/* Поиск людей по всему MessangeGo (по @нику или имени) — показывается под результатами поиска. */
import { useEffect, useState } from 'react';
import { useStore } from '../lib/store.js';
import { rpc } from '../lib/api.js';
import { Avatar, Spinner } from './ui.jsx';
import { UserName } from './plus.jsx';

export function usePeopleSearch(q) {
  const [state, setState] = useState({ q: '', users: [], loading: false });
  useEffect(() => {
    const query = q.trim().replace(/^@/, '');
    if (query.length < 2) { setState({ q: '', users: [], loading: false }); return; }
    setState((st) => ({ ...st, loading: true }));
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await rpc('users:search', { query });
        if (!alive) return;
        // найденных людей кладём в общий список, чтобы открывались профиль и карточка
        useStore.setState((s) => ({ users: { ...s.users, ...Object.fromEntries(r.users.map((u) => [u.id, { ...s.users[u.id], ...u }])) }, presence: { ...s.presence, ...(r.presence || {}) } }));
        setState({ q: query, users: r.users, loading: false });
      } catch { if (alive) setState({ q: query, users: [], loading: false }); }
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [q]);
  return state;
}

/** Блок «Люди в MessangeGo». exclude — id, которые уже показаны выше. */
export function PeopleResults({ q, exclude = [], onPick, title = 'Люди в MessangeGo' }) {
  const { users, loading } = usePeopleSearch(q);
  const presence = useStore((s) => s.presence);
  const list = users.filter((u) => !exclude.includes(u.id));
  if (q.trim().replace(/^@/, '').length < 2) return null;
  if (!loading && !list.length) return null;
  return (
    <div className="people-results">
      <div className="label-l muted pr-title">{title}{loading && <Spinner small />}</div>
      {list.map((u) => (
        <button key={u.id} className="people-row state" onClick={() => onPick(u)}>
          <Avatar user={u} size={44} presence={presence[u.id] || 'offline'} />
          <div className="grow" style={{ minWidth: 0 }}>
            <UserName user={u} className="body-l" badgeSize={15} />
            <div className="body-s muted ellipsis">@{u.username}</div>
          </div>
        </button>
      ))}
    </div>
  );
}
