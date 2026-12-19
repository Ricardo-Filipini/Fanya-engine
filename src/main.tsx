import { createRoot } from 'react-dom/client';
import './styles/theme.css';
import { App } from './App';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Elemento #root não encontrado em index.html.');
}

createRoot(rootEl).render(<App />);
