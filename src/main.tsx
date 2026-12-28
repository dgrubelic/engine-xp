import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'xp.css/dist/XP.css';
import './index.css';
import './shell/shell.css';
import { App } from './App';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Missing #root element in index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
