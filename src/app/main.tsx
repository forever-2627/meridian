import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../ui/App.js';
import './viewer.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('missing #root container');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
