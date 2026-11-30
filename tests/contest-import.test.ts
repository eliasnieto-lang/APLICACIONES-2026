import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { zipSync } from 'fflate';
import { createStudent, defaultSettings } from '../shared/defaults.js';
import { prepareContestDriveArchive } from '../shared/contest-drive-archive.js';
import { applyContestImport, previewContests } from '../shared/contest-import.js';
import { readContestWorkbook, type ContestSource } from '../shared/contest-workbook.js';
import type { AppState } from '../shared/types.js';

function fixture(): AppState {
  const settings = structuredClone(defaultSettings);
  const people = [
    ['MIRANDA VIDAL ANA SOFÍA', '1', 'D'], ['MORENO PINTO SAMUEL ÁNGEL', '4', 'F'],
    ['RAMOS DE LA CRUZ LUCÍA MARTHA', '2', 'E'], ['ZAMORA RODAS LUCÍA PAZ', '2', 'B'],
    ['MENDEZ ORTIZ DIEGO JOSÉ', '1', 'B'], ['MENDEZ ORTIZ DIEGO LUIS', '1', 'C'],
  ];
  const students = people.map(([name, grade, section], index) => createStudent({
    id: `prueba-${index}`, name, grade, section, code: `FICTICIO-${index}`,
    pdfIds: [`pdf-${index}`], reportApproval: { pdfId: `pdf-${index}`, approvedAt: '2026-11-30T00:00:00Z' },
  }, settings));
  return { settings, students, pdfs: [] };
}

function row(originalName: string, reference: string, grade = '', section = ''): ContestSource {
  return {
    originalName, reference, grade: grade ? `${grade}.º de secundaria` : '', section, result: '1.er puesto',
    event: { name: 'Concurso ficticio', date: '', scope: 'regional', source: '' }, source: 'Planilla de prueba', note: '', reviewIdentity: false,
  };
}

test('Reconoce variantes de escritura, apellidos compuestos y nombres incompletos sin asignar casos dudosos', () => {
  const state = fixture();
  const sources = [
    row('ANA SOFIA VIDAL MIRANDA', 'orden', '1'), row('MORNEO PINTO SAMUEL', 'error', '4', 'F'),
    row('RAMOS DE LA CRUZ LUCIA', 'parcial', '2'), row('MENDEZ ORTIZ DIEGO', 'homonimos', '1'),
    row('LUCIA', 'un-nombre', '2'), row('MIRANDA VIDAL ANA SOFIA', 'grado-conflictivo', '5'),
    { ...row('MIRANDA VIDAL ANA SOFIA', 'marcado', '1', 'D'), reviewIdentity: true },
    row('MENDOZA RODAS FELIPE', 'desconocido'),
  ];
  const result = previewContests(state, sources, 'preview');
  assert.deepEqual(result.rows.map(match => match.suggested), ['prueba-0', 'prueba-1', 'prueba-2', null, null, null, null, null]);
  assert.deepEqual(new Set(result.rows[3].candidates), new Set(['prueba-4', 'prueba-5']));
  assert.deepEqual(new Set(result.rows[4].candidates), new Set(['prueba-2', 'prueba-3']));
  assert.equal(result.rows[5].candidates[0], 'prueba-0');
  assert.equal(result.rows[7].candidates.length, 0);
});

test('Guarda el logro en la ficha elegida, completa datos faltantes y evita una segunda asignación', () => {
  const state = fixture();
  const source = row('MORNEO PINTO SAMUEL', 'ficha', '4', 'F');
  const student = state.students[1];
  const attendance = structuredClone(student.attendance);
  student.noContestParticipation = true;
  student.validated.commitment = true;
  const selections = JSON.stringify([[source.reference, student.id]]);
  const result = applyContestImport(state, [source], selections);
  assert.deepEqual(result, { added: 1, completed: 0, unchanged: 0 });
  const [saved] = student.institutional;
  assert.equal(saved.date, '');
  assert.equal(saved.validated, false);
  assert.equal(saved.placement, source.result);
  assert.equal(student.noContestParticipation, false);
  assert.equal(student.validated.commitment, false);
  assert.deepEqual(student.attendance, attendance);
  assert.equal(previewContests(state, [source], 'preview').rows[0].alreadySaved, true);
  assert.equal(applyContestImport(state, [source], selections).unchanged, 1);
  assert.throws(() => applyContestImport(state, [source], JSON.stringify([[source.reference, state.students[2].id]])), /otro expediente/);
  const completed = { ...source, event: { ...source.event, date: '2026-06-07', scope: 'national' as const } };
  assert.equal(previewContests(state, [completed], 'preview').rows[0].suggested, student.id);
  assert.deepEqual(applyContestImport(state, [completed], selections), { added: 0, completed: 1, unchanged: 0 });
  assert.equal(student.institutional.length, 1);
  assert.equal(student.institutional[0].date, '2026-06-07');
  assert.equal(student.institutional[0].scope, 'regional');
});

test('Lee los logros y deja pendientes los datos que la fuente no trae', async () => {
  const book = new ExcelJS.Workbook();
  const calendar = book.addWorksheet('CONCURSOS');
  calendar.getRow(4).values = ['Concurso', 'Alcance', 'Fecha', 'Fuente'];
  calendar.getRow(5).values = ['Concurso ficticio', null, new Date('2026-06-07T00:00:00Z'), 'Bases ficticias'];
  calendar.getRow(6).values = ['Concurso ficticio final', 'Nacional', null, 'Bases ficticias'];
  const records = book.addWorksheet('LOGROS');
  records.getRow(4).values = ['Apellidos y nombres', 'Grado', 'Sección', 'Concurso', 'Logro', 'Fuente', 'Observación', 'Revisar identidad', 'Referencia'];
  records.getRow(5).values = ['MIRANDA VIDAL ANA', 1, 'D', 'Concurso ficticio', 'Medalla de oro', 'Planilla ficticia', '', 'Sí', 'test-001'];
  records.getRow(6).values = ['MIRANDA VIDAL ANA', 1, 'D', 'Concurso ficticio final', '3.er puesto', 'Planilla ficticia', '', '', 'test-002'];
  const [record, final] = await readContestWorkbook(await book.xlsx.writeBuffer());
  assert.equal(record.event.date, '2026-06-07');
  assert.equal(record.event.scope, undefined);
  assert.equal(record.grade, '1.º de secundaria');
  assert.equal(record.reviewIdentity, true);
  assert.equal(final.event.scope, 'national');
  assert.equal(final.event.date, '');
});

test('El ZIP de Drive incorpora resultados de secundaria sin repetir premios de planillas duplicadas', async () => {
  const book = new ExcelJS.Workbook();
  const primary = book.addWorksheet('PRIMARIA');
  const secondary = book.addWorksheet('SECUNDARIA');
  for (const sheet of [primary, secondary]) {
    sheet.getRow(3).values = ['N', 'Apellidos y nombres', 'Grado', 'Puesto', 'Sede', 'Aula', 'Mérito'];
    const grade = sheet.name === 'PRIMARIA' ? '4 primaria' : '4 secundaria';
    sheet.getRow(4).values = [1, 'MORENO PINTO SAMUEL ÁNGEL', grade, 'Primer puesto', '', '4 F'];
  }
  const bytes = new Uint8Array(await book.xlsx.writeBuffer());
  const archive = zipSync({
    'Resultados originales/II CONCURSO REGIONAL DE CONCOCIMIENTOS - SAN MIGUEL DE ARCANGEL.xlsx': bytes,
    'Resultados originales/Otro registro/COLEGIO SAN MIGUEL DE ARCANGEL.xlsx': bytes,
    'Resultados originales/COLEGIO VIRGEN DE LAS MERCEDESS.xlsx': bytes,
  });
  const rows = await readContestWorkbook(await prepareContestDriveArchive(new Blob([archive])));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].result, '1.er puesto');
  assert.equal(rows[0].section, 'F');
  assert.equal(rows[0].reviewIdentity, false);
  assert.match(rows[0].source, /COLEGIO SAN MIGUEL DE ARCANGEL\.xlsx/);
});
