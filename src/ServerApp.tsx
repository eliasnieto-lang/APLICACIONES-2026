import { useEffect, useState, type FormEvent } from 'react';
import type { Session } from '../shared/access';
import App from './App';
import ConductPage from './ConductPage';
import { serverRequest } from './server-api';
import schoolLogo from './assets/colegio-albert-einstein.png?inline';
import './shared-access.css';

export default function ServerApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    serverRequest<Session>('/session', { signal: controller.signal })
      .then(setSession)
      .catch(() => { if (!controller.signal.aborted) setError('No se pudo conectar con el servidor.'); });
    return () => controller.abort();
  }, []);

  async function logIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setSigningIn(true);
    setError('');
    try {
      const result = await serverRequest<Session>('/session', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: fields.get('username'), password: fields.get('password') }),
      });
      setSession(result);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSigningIn(false);
    }
  }

  async function logOut() {
    setSession(await serverRequest<Session>('/session', { method: 'DELETE' }));
  }

  if (session?.mode === 'local') return <App />;
  if (session?.role === 'administrator') return <App onLogout={logOut} />;
  if (session?.role === 'collaborator') return <ConductPage onLogout={logOut} />;

  return <main className="card shared-login">
    <img src={schoolLogo} alt="Colegio Albert Einstein" />
    <h1>Círculos de Estudios</h1>
    {session ? <form onSubmit={logIn}>
      <label className="field"><span>Usuario</span><input name="username" autoComplete="username" autoCapitalize="none" maxLength={30} required /></label>
      <label className="field"><span>Contraseña</span><input name="password" type="password" autoComplete="current-password" maxLength={256} required /></label>
      {error && <p className="alert error" role="alert">{error}</p>}
      <button className="button primary" disabled={signingIn}>{signingIn ? 'Ingresando…' : 'Iniciar sesión'}</button>
    </form> : error ? <>
      <p className="alert error" role="alert">{error}</p>
      <button className="button secondary" onClick={() => window.location.reload()}>Reintentar</button>
    </> : <p role="status">Conectando con el servidor…</p>}
  </main>;
}
