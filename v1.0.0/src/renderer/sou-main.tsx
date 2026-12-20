import React from 'react';
import ReactDOM from 'react-dom/client';
import { SouApp } from './SouApp';
import '@fontsource/inter-tight/400.css';
import '@fontsource/inter-tight/500.css';
import '@fontsource/inter-tight/600.css';
import '@fontsource/inter-tight/700.css';
import './styles/index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <SouApp />
  </React.StrictMode>
);
