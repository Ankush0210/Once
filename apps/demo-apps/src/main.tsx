import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AppRoutes, ROUTER_FUTURE } from './App';
import { BASE, DemoProvider } from './demo-context';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DemoProvider>
      <BrowserRouter basename={BASE} future={ROUTER_FUTURE}>
        <AppRoutes />
      </BrowserRouter>
    </DemoProvider>
  </StrictMode>,
);
