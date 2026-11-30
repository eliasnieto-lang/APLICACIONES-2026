import ExcelJS from 'exceljs';
import { isReportApproved, normalizeCohort } from './policy.js';
import type { AppState } from './types.js';

export const PERFORMANCE_FILENAME = 'Plantilla_Desempeno.xlsx';
export const PERFORMANCE_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const PERFORMANCE_MAX_BYTES = 20 * 1024 * 1024;
export const DISCIPLINE_STATUSES = ['Sin incidencias', 'Completo con incidencias', 'En revisión'] as const;
export const ATTENDANCE_SHEET = 'ASISTENCIA Y PUNTUALIDAD';
export const DISCIPLINE_SHEET = 'DISCIPLINA';
const HEADER_ROW = 4;
const IDENTITY_HEADERS = ['Apellidos y nombres', 'Grado', 'Sección'];
const ATTENDANCE_FIELDS = ['Días lectivos', 'Días eximidos', 'Días asistidos', 'Ingresos puntuales', 'Asistencia verificada'];
const INCIDENT_FIELDS = ['Categoría', 'Fecha', 'Descripción de la incidencia', 'Medida aplicada', 'Evidencia o referencia', 'Incidencia verificada'];
const STATUS_HEADER = 'Estado de disciplina';
const ID_HEADER = 'Identificador del expediente';
const ATTENDANCE_HEADERS = [...IDENTITY_HEADERS, ...ATTENDANCE_FIELDS, ID_HEADER];
const DISCIPLINE_HEADERS = [...IDENTITY_HEADERS, STATUS_HEADER, ...INCIDENT_FIELDS.slice(0, 3), 'Incidencia verificada', 'Medida aplicada (opcional)', 'Evidencia o referencia (opcional)', ID_HEADER];
const LEGACY_PERFORMANCE_HEADERS = ['N.°', ...IDENTITY_HEADERS, ...ATTENDANCE_FIELDS, STATUS_HEADER, ID_HEADER];
const LEGACY_INCIDENT_HEADERS = ['N.°', ...INCIDENT_FIELDS];
const burgundy = 'FF801B32';
const white = 'FFFFFFFF';
const ink = 'FF302A35';
const inputColor = 'FFFFF8E7';
const identityColor = 'FFF0EDF3';
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

function formSheet(book: ExcelJS.Workbook, name: string, title: string, help: [string, string], headers: string[], widths: number[]) {
  const visibleColumns = headers.length - 1;
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 1, ySplit: HEADER_ROW, zoomScale: 90, showGridLines: false }] });
  sheet.columns = widths.map(width => ({ width }));
  sheet.getColumn(headers.length).hidden = true;
  sheet.mergeCells(1, 1, 1, visibleColumns);
  sheet.getRow(1).height = 32;
  sheet.getCell('A1').value = title;
  sheet.getCell('A1').font = { color: { argb: white }, size: 17, bold: true };
  sheet.getCell('A1').fill = fill(burgundy);
  sheet.getCell('A1').alignment = { vertical: 'middle', indent: 1 };
  help.forEach((line, index) => {
    const row = index + 2;
    sheet.mergeCells(row, 1, row, visibleColumns);
    sheet.getRow(row).height = 24;
    const cell = sheet.getCell(`A${row}`);
    cell.value = line;
    cell.font = { color: { argb: ink }, size: 11 };
    cell.alignment = { vertical: 'middle', indent: 1, wrapText: true };
  });
  const header = sheet.getRow(HEADER_ROW);
  header.values = headers;
  header.height = 30;
  header.eachCell(cell => {
    cell.font = { color: { argb: white }, bold: true, size: 11 };
    cell.fill = fill(burgundy);
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  return sheet;
}

function styleEntryRow(row: ExcelJS.Row, columns: number, firstInput: number) {
  row.height = 30;
  for (let index = 1; index <= columns; index++) {
    const cell = row.getCell(index);
    cell.fill = fill(index < firstInput ? identityColor : inputColor);
    cell.font = { size: 11, color: { argb: ink } };
    cell.alignment = { vertical: 'middle', wrapText: true };
    cell.border = { bottom: { style: 'hair', color: { argb: 'FFE1D7DA' } } };
  }
}

const choice = (formula: string): ExcelJS.DataValidation => ({
  type: 'list', allowBlank: true, formulae: [formula], showErrorMessage: true,
  errorStyle: 'stop', errorTitle: 'Selecciona una opción', error: 'Elige un valor de la lista desplegable.',
});

function validateRange(sheet: ExcelJS.Worksheet, range: string, rule: ExcelJS.DataValidation) {
  // ExcelJS supports range validation on worksheets, although its types only expose the cell setter.
  const worksheet = sheet as ExcelJS.Worksheet & { dataValidations: { add(address: string, validation: ExcelJS.DataValidation): void } };
  worksheet.dataValidations.add(range, rule);
}

export function buildPerformanceWorkbook(state: Pick<AppState, 'students' | 'settings'>) {
  const book = new ExcelJS.Workbook();
  book.creator = 'Colegio Albert Einstein · Círculos de Estudios';
  book.title = 'Plantilla de asistencia y disciplina';
  const attendance = formSheet(book, ATTENDANCE_SHEET, 'Asistencia y puntualidad', [
    'Busca al alumno y completa los cuatro conteos en su fila. Escribe 0 si no hubo días eximidos.',
    'Los días lectivos incluyen los eximidos. Marca Sí en Asistencia verificada cuando hayas revisado los datos.',
  ], ATTENDANCE_HEADERS, [41, 21, 9, 13, 13, 13, 16, 19, 32]);
  const discipline = formSheet(book, DISCIPLINE_SHEET, 'Disciplina', [
    'Si el alumno no tuvo incidencias, elige Sin incidencias y deja los demás campos vacíos.',
    'Si hubo una incidencia, completa categoría, fecha y descripción. Para otro caso, duplica la fila del alumno.',
  ], DISCIPLINE_HEADERS, [37, 20, 9, 25, 27, 15, 36, 17, 25, 27, 32]);

  const roster = state.students.filter(student => isReportApproved(student) && normalizeCohort(student.grade, student.section))
    .sort((a, b) => a.grade.localeCompare(b.grade, 'es') || a.section.localeCompare(b.section, 'es') || a.name.localeCompare(b.name, 'es'));
  const attendanceCount: ExcelJS.DataValidation = { type: 'whole', operator: 'between', allowBlank: true, formulae: [0, 10000], showErrorMessage: true, errorStyle: 'stop', errorTitle: 'Conteo inválido', error: 'Escribe un número entero de 0 a 10 000.' };
  const verified = choice('"Sí,No"');
  const rowCount = roster.length || 60;
  for (let index = 0; index < rowCount; index++) {
    const student = roster[index];
    const attendanceRow = attendance.getRow(HEADER_ROW + index + 1);
    const disciplineRow = discipline.getRow(HEADER_ROW + index + 1);
    for (const [row, headers] of [[attendanceRow, ATTENDANCE_HEADERS], [disciplineRow, DISCIPLINE_HEADERS]] as const) {
      if (student) {
        row.values = [student.name, student.grade, student.section];
        row.getCell(headers.length).value = student.id;
      }
      styleEntryRow(row, headers.length - 1, student ? 4 : 1);
    }
    disciplineRow.getCell(6).numFmt = 'dd/mm/yyyy';
  }
  const lastRow = HEADER_ROW + rowCount;
  attendance.autoFilter = `A4:I${lastRow}`;
  discipline.autoFilter = `A4:K${lastRow}`;
  validateRange(attendance, `D5:G${lastRow}`, attendanceCount);
  validateRange(attendance, `H5:H${lastRow}`, verified);
  validateRange(discipline, `D5:D${lastRow}`, choice(`"${DISCIPLINE_STATUSES.join(',')}"`));
  validateRange(discipline, `H5:H${lastRow}`, verified);

  if (state.settings.disciplineTypes.length) {
    const categories = book.addWorksheet('CATEGORIAS', { state: 'hidden' });
    state.settings.disciplineTypes.forEach(category => categories.addRow([category.name]));
    book.definedNames.add(`CATEGORIAS!$A$1:$A$${state.settings.disciplineTypes.length}`, 'CategoriasDisciplina');
    validateRange(discipline, `E5:E${lastRow}`, choice('CategoriasDisciplina'));
  }
  return book;
}

export interface PerformanceRow { number: number; values: ExcelJS.CellValue[] }
export type PerformanceWorkbookRows =
  | { attendance: PerformanceRow[]; discipline: PerformanceRow[] }
  | { performance: PerformanceRow[]; incidents: PerformanceRow[] };

export async function readPerformanceWorkbook(bytes: ArrayBuffer): Promise<PerformanceWorkbookRows> {
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(bytes); }
  catch { throw new Error('No se pudo leer el archivo. Usa la plantilla de Desempeño en formato Excel (.xlsx).'); }

  const rows = (name: string, headers: string[]) => {
    const sheet = book.getWorksheet(name);
    if (!sheet || headers.some((header, index) => sheet.getRow(HEADER_ROW).getCell(index + 1).text.trim() !== header)) {
      throw new Error(`Revisa la hoja ${name}. Usa una plantilla descargada de Desempeño en Excel y conserva sus encabezados.`);
    }
    const result: PerformanceRow[] = [];
    sheet.eachRow((row, number) => {
      if (number > HEADER_ROW) result.push({ number, values: headers.map((_, index) => row.getCell(index + 1).value) });
    });
    return result;
  };

  if (!book.getWorksheet(ATTENDANCE_SHEET) && !book.getWorksheet(DISCIPLINE_SHEET) && book.getWorksheet('DESEMPEÑO')) {
    return { performance: rows('DESEMPEÑO', LEGACY_PERFORMANCE_HEADERS), incidents: rows('INCIDENCIAS', LEGACY_INCIDENT_HEADERS) };
  }
  return { attendance: rows(ATTENDANCE_SHEET, ATTENDANCE_HEADERS), discipline: rows(DISCIPLINE_SHEET, DISCIPLINE_HEADERS) };
}
