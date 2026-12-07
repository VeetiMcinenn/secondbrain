import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './features.tsx';
import { store } from './app/store.ts';
import './styles.css';

void store.load().then(() => store.connect());

createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
