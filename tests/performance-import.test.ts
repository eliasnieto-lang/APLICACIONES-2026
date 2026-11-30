import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { createStudent, defaultSettings } from '../shared/defaults.js';
import { applyPerformanceImport, planPerformanceImport } from '../shared/performance-import.js';
import { ATTENDANCE_SHEET, DISCIPLINE_SHEET, buildPerformanceWorkbook, readPerformanceWorkbook } from '../shared/performance-workbook.js';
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

test('Ambas pestañas incluyen el mismo padrón, separan homónimos y admiten varias incidencias por alumno', async () => {
  const state = fixture();
  const [first, second, third] = state.students;
  first.validated.performance = true;
  const beforeAcademic = structuredClone(state.students.map(student => student.academic));
  const book = buildPerformanceWorkbook(state);
  const attendance = book.getWorksheet(ATTENDANCE_SHEET)!;
  const discipline = book.getWorksheet(DISCIPLINE_SHEET)!;
  assert.deepEqual(book.worksheets.filter(sheet => sheet.state === 'visible').map(sheet => sheet.name), [ATTENDANCE_SHEET, DISCIPLINE_SHEET]);
  assert(attendance.getColumn(9).hidden && discipline.getColumn(11).hidden);
  for (const [index, student] of state.students.entries()) {
    const row = index + 5;
    for (const sheet of [attendance, discipline]) {
      assert.equal(sheet.getCell(`A${row}`).value, student.name);
      assert.equal(sheet.getCell(`B${row}`).value, student.grade);
      assert.equal(sheet.getCell(`C${row}`).value, student.section);
    }
    assert.equal(attendance.getCell(`I${row}`).value, student.id);
    assert.equal(discipline.getCell(`K${row}`).value, student.id);
  }
  Object.entries({ D5: 20, E5: 2, F5: 17, G5: 16, H5: 'Sí' })
    .forEach(([cell, value]) => { attendance.getCell(cell).value = value; });
  discipline.getCell('D5').value = 'Sin incidencias';
  discipline.getRow(6).values = [second.name, second.grade, second.section, 'Completo con incidencias', 'Incidencia leve', new Date('2026-11-12T00:00:00Z'), 'Primera incidencia nueva', 'Sí', null, null, second.id];
  discipline.getRow(8).values = [second.name, second.grade, second.section, 'Completo con incidencias', 'Incidencia leve', '18/11/2026', 'Segunda incidencia nueva', 'Sí', 'Aviso', 'Acta 1', second.id];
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
  const sheet = book.getWorksheet(ATTENDANCE_SHEET)!;
  sheet.getRow(5).values = ['Ficticio Pena Angel', 'segundo', 'a', 21, 0, 20, 20, 'No'];
  sheet.getRow(6).values = ['Ficticio Peña Ángel', '2', 'B', 20, 2, 19, 19, 'Sí'];
  sheet.getRow(7).values = ['Ficticio Peña Ángel', '2', 'B', 20, 2, 18, 18, 'Sí'];
  book.getWorksheet(DISCIPLINE_SHEET)!.getRow(5).values = ['Ficticio Pena Angel', '2', 'A', 'En revisión', 'Incidencia leve', '31/11/2026', 'Con fecha inválida'];
  const before = structuredClone(state);
  const plan = planPerformanceImport(state, await readPerformanceWorkbook(await book.xlsx.writeBuffer()));
  assert.equal(plan.changes[0].student.id, state.students[0].id);
  assert(plan.errors.some(error => /fila 6.*días exigibles/.test(error)));
  assert(plan.errors.some(error => /fila 7.*una sola fila/.test(error)));
  assert(plan.errors.some(error => /DISCIPLINA, fila 5.*fecha válida/.test(error)));
  assert.deepEqual(state, before);
});

test('Un Excel preparado con DESEMPEÑO e INCIDENCIAS se puede seguir importando', async () => {
  const state = fixture();
  const student = state.students[0];
  const book = new ExcelJS.Workbook();
  const performance = book.addWorksheet('DESEMPEÑO');
  performance.getRow(4).values = ['N.°', 'Apellidos y nombres', 'Grado', 'Sección', 'Días lectivos', 'Días eximidos', 'Días asistidos', 'Ingresos puntuales', 'Asistencia verificada', 'Estado de disciplina', 'Identificador del expediente'];
  performance.getRow(5).values = [1, student.name, student.grade, student.section, 32, 0, 30, 29, 'Sí', 'En revisión', student.id];
  const incidents = book.addWorksheet('INCIDENCIAS');
  incidents.getRow(4).values = ['N.°', 'Categoría', 'Fecha', 'Descripción de la incidencia', 'Medida aplicada', 'Evidencia o referencia', 'Incidencia verificada'];
  incidents.getRow(5).values = [1, 'Incidencia leve', '30/11/2026', 'Registro ficticio previo al cambio de formato'];
  const plan = planPerformanceImport(state, await readPerformanceWorkbook(await book.xlsx.writeBuffer()));
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.changes.length, 1);
  applyPerformanceImport(plan.changes);
  assert.equal(student.attendance.punctual, 29);
  assert.equal(student.discipline.incidents[0].description, 'Registro ficticio previo al cambio de formato');
  assert.equal(student.discipline.confirmed, false);
});
