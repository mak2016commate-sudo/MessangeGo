import { useEffect, useState } from 'react';
import { isPhone, onPhoneChange } from './device.js';
import { useStore } from './store.js';
import { IconButton } from '../components/ui.jsx';

export function usePhone() {
  const [phone, setPhone] = useState(isPhone());
  useEffect(() => onPhoneChange(setPhone), []);
  return phone;
}

/** Кнопка «Назад» в шапке экрана — только на телефоне */
export function PhoneBack({ onClick }) {
  const phone = usePhone();
  const close = useStore((s) => s.closeDetail);
  if (!phone) return null;
  return <IconButton icon="arrow_back" className="phone-back" tip="Назад" onClick={(e) => { e.stopPropagation(); (onClick || close)(); }} />;
}
