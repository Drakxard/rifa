import { createRoot } from 'react-dom/client';
import { RifaApp } from './App';
import { AppUpdates } from './AppUpdates';
import './style.css';
import './flow.css';
createRoot(document.getElementById('root')!).render(<AppUpdates><RifaApp/></AppUpdates>);
