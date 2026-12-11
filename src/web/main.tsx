import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './features.tsx';
import { store } from './app/store.ts';
// Fonts for the styles, bundled so they work offline; a browser only downloads one when a style uses it.
import '@fontsource-variable/manrope/wght.css';
import '@fontsource-variable/archivo/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import '@fontsource-variable/outfit/wght.css';
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@fontsource-variable/space-grotesk/wght.css';
import './styles.css';

void store.load().then(() => store.connect());

createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
