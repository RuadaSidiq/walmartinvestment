import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Root } from '../shared/ui.tsx';
import '../shared/styles.css';
import './customer.css';
import { App } from './App.tsx';
import { startPwa } from './pwa.ts';
startPwa();
createRoot(document.getElementById('root')!).render(<Root><BrowserRouter><App /></BrowserRouter></Root>);
