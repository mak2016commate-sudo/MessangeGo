import { createRoot } from 'react-dom/client';
import '@fontsource-variable/roboto-flex/full.css';
import 'material-symbols/rounded.css';
import 'flag-icons/css/flag-icons.min.css';
import './styles/m3.css';
import './styles/app.css';
import App from './App.jsx';
import { installRipple } from './components/ui.jsx';
import { applyTheme } from './lib/theme.js';
import { initNative } from './lib/native.js';
import './lib/device.js';

try {
  const s = JSON.parse(localStorage.getItem('mg.settings')) || {};
  applyTheme({ seed: s.seed || '#6750A4', mode: s.mode || 'system', variant: s.variant || 'tonal' });
} catch {
  applyTheme({ seed: '#6750A4', mode: 'system', variant: 'tonal' });
}
installRipple();
initNative();
if (window.desktop) document.documentElement.classList.add('desktop');

createRoot(document.getElementById('root')).render(<App />);
