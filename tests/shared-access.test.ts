import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';
import { createSharedAccess } from '../server/access.js';
import { defaultSettings } from '../shared/defaults.js';
import type { AppState, PdfRecord } from '../shared/types.js';
import type { ConductDetail } from '../shared/access.js';

const { makeCompactPdf } = createRequire(import.meta.url)('./compact-report-fixture.cjs');
const origin = 'https://circulos.example.test';
const config = {
  CIRCULOS_SHARED_REQUIRED: '1',
  CIRCULOS_SHARED_ORIGIN: origin,
  CIRCULOS_ADMIN_PASSWORD: 'a-password-for-tests-only-001',
  CIRCULOS_COLLABORATOR_PASSWORD: 'a-password-for-tests-only-002',
};

async function withServer<T>(dataDir: string, accessEnv: NodeJS.ProcessEnv, run: (base: string) => Promise<T>) {
  const app = createApp({ dataDir, accessEnv });
  const server: Server = await new Promise(resolve => { const service = app.listen(0, '127.0.0.1', () => resolve(service)); });
  try {
    const address = server.address();
    assert(address && typeof address === 'object');
    return await run(`http://127.0.0.1:${address.port}/api`);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    app.locals.store.close();
  }
}

function client(base: string, cookie = '') {
  return (route: string, method = 'GET', body?: unknown, requestOrigin = origin) => {
    const headers = new Headers({ Origin: requestOrigin });
    if (cookie) headers.set('Cookie', cookie);
    if (body !== undefined && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
    return fetch(base + route, { method, headers, body: body instanceof FormData ? body : JSON.stringify(body) });
  };
}

async function signIn(base: string, role: 'administrator' | 'collaborator') {
  const username = role === 'administrator' ? 'administrador' : 'colaborador';
  const password = role === 'administrator' ? config.CIRCULOS_ADMIN_PASSWORD : config.CIRCULOS_COLLABORATOR_PASSWORD;
  const response = await client(base)('/session', 'POST', { username, password });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { mode: 'shared', role });
  const cookie = response.headers.get('set-cookie');
  assert(cookie?.startsWith('__Host-circulos-session='));
  assert.match(cookie!, /HttpOnly; Secure; SameSite=Strict/);
  return client(base, cookie!.split(';')[0]);
}

test('El modo compartido de alojamiento exige origen HTTPS y dos credenciales distintas', () => {
  assert.equal(createSharedAccess({}), null);
  assert.throws(() => createSharedAccess({ CIRCULOS_SHARED_REQUIRED: '1' }), /origen HTTPS/);
  assert.throws(() => createSharedAccess({ ...config, CIRCULOS_SHARED_ORIGIN: 'http://127.0.0.1:3001' }), /origen HTTPS/);
  assert.throws(() => createSharedAccess({ ...config, CIRCULOS_COLLABORATOR_PASSWORD: config.CIRCULOS_ADMIN_PASSWORD }), /contraseñas distintas/);
});

test('Dos sesiones comparten la disciplina con permisos separados y conservan la libreta del respaldo', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'circulos-shared-test-'));
  const pdf: Buffer = makeCompactPdf(defaultSettings, { code: 'COMPARTIDO-1', name: 'ESTUDIANTE FICTICIO', grade: '1', section: 'A' });
  const description = 'Incidencia ficticia de la cuenta colaboradora';
  const hostedDir = path.join(directory, 'shared');

  try {
    const backup = await withServer(path.join(directory, 'original'), {}, async base => {
      const local = client(base);
      assert.deepEqual(await (await local('/session')).json(), { mode: 'local' });
      const form = new FormData();
      form.append('files', new Blob([new Uint8Array(pdf)], { type: 'application/pdf' }), 'BOLETA_1ro año A_Secundaria_ESTUDIANTE FICTICIO.pdf');
      const upload = await local('/pdfs', 'POST', form);
      assert.equal(upload.status, 201, await upload.clone().text());
      const { pdfs }: { pdfs: PdfRecord[] } = await upload.json();
      const confirmed = await local(`/pdfs/${pdfs[0].id}`, 'PUT', { action: 'validate' });
      assert.equal(confirmed.status, 200, await confirmed.clone().text());
      return (await local('/backup')).json();
    });

    await withServer(hostedDir, config, async base => {
      const anonymous = client(base);
      assert.equal((await anonymous('/health')).status, 200);
      assert.equal((await anonymous('/state')).status, 401);
      assert.equal((await anonymous('/conduct')).status, 401);
      assert.equal((await anonymous('/session', 'POST', { username: 'administrador', password: config.CIRCULOS_ADMIN_PASSWORD }, 'https://other.example.test')).status, 403);

      const admin = await signIn(base, 'administrator');
      const collaborator = await signIn(base, 'collaborator');
      const restore = await admin('/restore', 'POST', backup);
      assert.equal(restore.status, 200, await restore.clone().text());
      const original: AppState = await (await admin('/state')).json();
      const student = original.students[0];
      for (const [route, method] of [
        ['/state', 'GET'], ['/backup', 'GET'], ['/export', 'GET'], ['/restore', 'POST'], ['/settings', 'PUT'],
        [`/students/${student.id}`, 'PUT'], [`/pdfs/${original.pdfs[0].id}/file`, 'GET'], ['/evaluation?dataset=real', 'DELETE'],
      ]) assert.equal((await collaborator(route, method)).status, 403, route);

      const list = await (await collaborator('/conduct')).json();
      assert.deepEqual(list, [{ id: student.id, name: student.name, grade: student.grade, section: student.section, confirmed: false, ready: true }]);
      const route = `/conduct/${student.id}`;
      const entry: ConductDetail = await (await collaborator(route)).json();
      assert.deepEqual(Object.keys(entry).sort(), ['closed', 'confirmed', 'discipline', 'grade', 'id', 'name', 'ready', 'section', 'types', 'updatedAt']);
      const change = {
        expectedUpdatedAt: entry.updatedAt,
        discipline: { confirmed: true, incidents: [{ id: 'prueba-1', typeId: entry.types[0].id, date: '2026-11-30', description, verified: true }] },
      };
      assert.equal((await collaborator(route, 'PUT', { ...change, academic: [] })).status, 400);
      assert.equal((await collaborator(route, 'PUT', change, 'https://other.example.test')).status, 403);
      const saved = await collaborator(route, 'PUT', change);
      assert.equal(saved.status, 200, await saved.clone().text());
      assert.equal((await collaborator(route, 'PUT', change)).status, 409);
      assert.equal((await admin(`/students/${student.id}`, 'PUT', student)).status, 409);

      const current: AppState = await (await admin('/state')).json();
      assert.equal(current.students[0].discipline.incidents[0].description, description);
      assert.equal(current.students[0].history.at(-1)?.field, 'Disciplina · colaborador');
      assert.equal(current.students[0].validated.performance, false);
      assert.deepEqual(current.students[0].academic, student.academic);
      assert.deepEqual(current.students[0].attendance, student.attendance);
      const closed = await admin('/settings', 'PUT', { ...current.settings, criteriaApproved: true, closed: true });
      assert.equal(closed.status, 200, await closed.clone().text());
      assert.equal((await collaborator(route, 'PUT', change)).status, 423);
      assert.equal((await collaborator('/session', 'DELETE')).status, 200);
      assert.equal((await collaborator('/conduct')).status, 401);
    });

    await withServer(hostedDir, config, async base => {
      const admin = await signIn(base, 'administrator');
      const state: AppState = await (await admin('/state')).json();
      assert.equal(state.students[0].discipline.incidents[0].description, description);
      const file = await admin(`/pdfs/${state.pdfs[0].id}/file`);
      assert.equal(file.status, 200);
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), pdf);
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
