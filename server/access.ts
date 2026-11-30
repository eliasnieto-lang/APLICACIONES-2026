import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import express, { type Request, type RequestHandler } from 'express';
import type { AccountRole, Session } from '../shared/access.js';

const sessionLifetime = 8 * 60 * 60 * 1000;
const attemptWindow = 60 * 1000;

export function createSharedAccess(env: NodeJS.ProcessEnv = process.env) {
  const { CIRCULOS_SHARED_ORIGIN: address, CIRCULOS_ADMIN_PASSWORD: admin, CIRCULOS_COLLABORATOR_PASSWORD: collaborator } = env;
  const required = env.CIRCULOS_SHARED_REQUIRED === '1';
  if (!required && address === undefined && admin === undefined && collaborator === undefined) return null;

  const origin = URL.parse(address ?? '');
  const localHttp = !required && origin?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (!origin || (!localHttp && origin.protocol !== 'https:') || origin.href !== `${origin.origin}/`) {
    throw new Error('CIRCULOS_SHARED_ORIGIN debe ser el origen HTTPS de la aplicación.');
  }
  if (!admin || !collaborator || admin.length < 24 || collaborator.length < 24 || admin.length > 256 || collaborator.length > 256 || admin === collaborator) {
    throw new Error('Configura contraseñas distintas de 24 a 256 caracteres en CIRCULOS_ADMIN_PASSWORD y CIRCULOS_COLLABORATOR_PASSWORD.');
  }

  const salt = randomBytes(16);
  const accounts: Record<string, { role: AccountRole; hash: Buffer }> = {
    administrador: { role: 'administrator', hash: scryptSync(admin, salt, 32) },
    colaborador: { role: 'collaborator', hash: scryptSync(collaborator, salt, 32) },
  };
  const sessions = new Map<string, { role: AccountRole; expires: number }>();
  const cookie = localHttp ? 'circulos-session' : '__Host-circulos-session';
  const cookieOptions = { httpOnly: true, secure: !localHttp, sameSite: 'strict' as const, path: '/' };
  let windowEnds = 0;
  let failedAttempts = 0;

  function sessionId(req: Request) {
    return req.get('cookie')?.split(';').map(value => value.trim()).find(value => value.startsWith(`${cookie}=`))?.slice(cookie.length + 1) ?? '';
  }

  function sessionRole(req: Request) {
    const key = sessionId(req);
    const session = sessions.get(key);
    if (session && session.expires > Date.now()) return session.role;
    sessions.delete(key);
    return null;
  }

  const sameOrigin: RequestHandler = (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method) && req.get('origin') !== origin.origin) {
      res.status(403).json({ error: 'Abre la aplicación desde su enlace de acceso e inténtalo de nuevo.' });
      return;
    }
    next();
  };

  const session = express.Router();
  session.get('/', (req, res) => {
    const result: Session = { mode: 'shared', role: sessionRole(req) };
    res.json(result);
  });
  session.post('/', express.json({ limit: '4kb' }), (req, res) => {
    const now = Date.now();
    if (now >= windowEnds) {
      failedAttempts = 0;
      windowEnds = now + attemptWindow;
    }
    if (failedAttempts >= 10) {
      res.status(429).json({ error: 'Demasiados intentos de acceso. Vuelve a intentarlo en un minuto.' });
      return;
    }
    const { username, password } = req.body ?? {};
    const account = typeof username === 'string' && Object.hasOwn(accounts, username) ? accounts[username] : undefined;
    if (!account || typeof password !== 'string' || password.length > 256 || !timingSafeEqual(account.hash, scryptSync(password, salt, 32))) {
      failedAttempts++;
      res.status(401).json({ error: 'El usuario o la contraseña son incorrectos.' });
      return;
    }

    for (const [key, value] of sessions) if (value.expires <= now) sessions.delete(key);
    sessions.delete(sessionId(req));
    const key = randomBytes(32).toString('hex');
    sessions.set(key, { role: account.role, expires: now + sessionLifetime });
    const result: Session = { mode: 'shared', role: account.role };
    res.cookie(cookie, key, { ...cookieOptions, maxAge: sessionLifetime }).json(result);
  });
  session.delete('/', (req, res) => {
    sessions.delete(sessionId(req));
    res.clearCookie(cookie, cookieOptions).json({ mode: 'shared', role: null } satisfies Session);
  });

  const requireSession: RequestHandler = (req, res, next) => {
    const role = sessionRole(req);
    if (!role) {
      res.status(401).json({ error: 'Inicia sesión para acceder a los registros.' });
      return;
    }
    res.locals.accountRole = role;
    next();
  };

  const requireAdministrator: RequestHandler = (_req, res, next) => {
    if (res.locals.accountRole !== 'administrator') {
      res.status(403).json({ error: 'Esta operación requiere la cuenta de administración.' });
      return;
    }
    next();
  };

  return { session, sameOrigin, requireSession, requireAdministrator };
}
