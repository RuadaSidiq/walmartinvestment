import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Root } from '../shared/ui.tsx';
import '../shared/styles.css';
import './admin.css';
import { App } from './App.tsx';
createRoot(document.getElementById('root')!).render(<Root><BrowserRouter basename="/admin"><App /></BrowserRouter></Root>);
