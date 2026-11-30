import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudent, defaultSettings } from '../shared/defaults.js';
import { applyPerformanceImport, planPerformanceImport } from '../shared/performance-import.js';
import { buildPerformanceWorkbook, readPerformanceWorkbook } from '../shared/performance-workbook.js';
import type { AppState } from '../shared/types.js';

function fixture(): AppState {
  const settings = structuredClone(defaultSettings);
  const students = ['A', 'B', 'F'].map(section => createStudent({
    code: `PRUEBA-${section}`, name: 'FICTICIO PEÑA ÁNGEL', grade: '2', section,
    pdfIds: [`pdf-${section}`], reportApproval: { pdfId: `pdf-${section}`, approvedAt: '2026-11-30T00:00:00Z' },
  }, settings));
  students[1].discipline.incidents.push({ id: 'previa', typeId: 'grave', date: '2026-11-04', description: 'Incidencia anterior', measure: '', evidence: '', verified: true });
  return { students, settings, pdfs: [] };
}

test('La plantilla con expedientes separa homónimos, conserva incidencias anteriores y se puede cargar de nuevo', async () => {
  const state = fixture();
  const [first, second, third] = state.students;
  first.validated.performance = true;
  const beforeAcademic = structuredClone(state.students.map(student => student.academic));
  const book = buildPerformanceWorkbook(state);
  const performance = book.getWorksheet('DESEMPEÑO')!;
  assert.equal(performance.getColumn(11).hidden, true);
  assert.equal(performance.getCell('K7').value, third.id);
  Object.entries({ E5: 20, F5: 2, G5: 17, H5: 16, I5: 'Sí', J5: 'Sin incidencias', J6: 'Completo con incidencias' })
    .forEach(([cell, value]) => { performance.getCell(cell).value = value; });
  const incidents = book.getWorksheet('INCIDENCIAS')!;
  incidents.getRow(5).values = [2, 'Incidencia leve', new Date('2026-11-12T00:00:00Z'), 'Primera incidencia nueva', null, null, 'Sí'];
  incidents.getRow(6).values = [2, 'Incidencia leve', '18/11/2026', 'Segunda incidencia nueva', 'Aviso', 'Acta 1', 'Sí'];
  const rows = await readPerformanceWorkbook(await book.xlsx.writeBuffer());
  const plan = planPerformanceImport(state, rows);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.changes.length, 2);
  assert.equal(first.attendance.required, null);
  applyPerformanceImport(plan.changes);

  assert.deepEqual(first.attendance, { required: 20, exempted: 2, attended: 17, punctual: 16, validated: true });
  assert.deepEqual(first.discipline, { confirmed: true, incidents: [] });
  assert.equal(first.validated.performance, false);
  assert.deepEqual(second.discipline.incidents.map(item => item.date), ['2026-11-04', '2026-11-12', '2026-11-18']);
  assert.equal(second.discipline.incidents[0].id, 'previa');
  assert.equal(second.discipline.confirmed, true);
  assert.equal(third.history.length, 0);
  assert.deepEqual(state.students.map(student => student.academic), beforeAcademic);
  const replay = planPerformanceImport(state, rows);
  assert.deepEqual(replay.errors, []);
  assert.equal(replay.changes.length, 0);
  assert.equal(replay.unchanged, 2);
});

test('La plantilla vacía identifica por nombre y aula y señala cualquier fila que impida la carga', async () => {
  const state = fixture();
  const book = buildPerformanceWorkbook({ students: [], settings: state.settings });
  const sheet = book.getWorksheet('DESEMPEÑO')!;
  sheet.getRow(5).values = [1, 'Ficticio Pena Angel', 'segundo', 'a', 21, 0, 20, 20, 'No'];
  sheet.getRow(6).values = [2, 'Ficticio Peña Ángel', '2', 'B', 20, 2, 19, 19, 'Sí', 'Sin incidencias'];
  sheet.getRow(7).values = [3, 'Ficticio Peña Ángel', '2', 'B', null, null, null, null, null, 'Sin incidencias'];
  book.getWorksheet('INCIDENCIAS')!.getRow(5).values = [99, 'Incidencia leve', '30/11/2026', 'N.° sin fila', null, null, 'No'];
  const before = structuredClone(state);
  const plan = planPerformanceImport(state, await readPerformanceWorkbook(await book.xlsx.writeBuffer()));
  assert.equal(plan.changes[0].student.id, state.students[0].id);
  assert(plan.errors.some(error => /fila 6.*días exigibles/.test(error)));
  assert(plan.errors.some(error => /fila 7.*más de una fila/.test(error)));
  assert(plan.errors.some(error => /fila 5.*99 no aparece/.test(error)));
  assert.deepEqual(state, before);
});
