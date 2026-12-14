import { StrictMode, Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider } from './data/store';
import App from './App';
import { setDefaultName } from './components/Skynza';
import { installSoundEffects } from './lib/sound';
import './styles.css';

installSoundEffects(); // clicks, menu notes, toggles (see lib/sound.ts)
setDefaultName();

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error)
      return (
        <div className="boot">
          <p className="empty-t">Something went wrong</p>
          <p className="muted">{this.state.error.message}</p>
          <p className="muted small">Your data is safe in your Google Sheet. Reload to continue.</p>
          <button className="btn primary" onClick={() => window.location.reload()}>Reload</button>
        </div>
      );
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <StoreProvider>
        <App />
      </StoreProvider>
    </ErrorBoundary>
  </StrictMode>,
);
