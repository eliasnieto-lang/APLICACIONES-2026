import ExcelJS from 'exceljs';
import { isReportApproved, normalizeCohort } from './policy.js';
import type { AppState } from './types.js';

export const PERFORMANCE_FILENAME = 'Plantilla_Desempeno.xlsx';
export const PERFORMANCE_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const PERFORMANCE_MAX_BYTES = 20 * 1024 * 1024;
export const DISCIPLINE_STATUSES = ['Sin incidencias', 'Completo con incidencias', 'En revisión'] as const;
const HEADER_ROW = 4;
const PERFORMANCE_HEADERS = ['N.°', 'Apellidos y nombres', 'Grado', 'Sección', 'Días lectivos', 'Días eximidos', 'Días asistidos', 'Ingresos puntuales', 'Asistencia verificada', 'Estado de disciplina', 'Identificador del expediente'];
const INCIDENT_HEADERS = ['N.°', 'Categoría', 'Fecha', 'Descripción de la incidencia', 'Medida aplicada', 'Evidencia o referencia', 'Incidencia verificada'];
const burgundy = 'FF801B32';
const white = 'FFFFFFFF';
const ink = 'FF302A35';
const inputColor = 'FFFFF8E7';
const identityColor = 'FFF0EDF3';
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

function formSheet(book: ExcelJS.Workbook, name: string, title: string, help: string, headers: string[], widths: number[], visibleColumns = headers.length) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: HEADER_ROW, showGridLines: false }] });
  sheet.columns = widths.map(width => ({ width }));
  if (visibleColumns > 1) sheet.mergeCells(1, 1, 1, visibleColumns);
  sheet.getRow(1).height = 32;
  sheet.getCell('A1').value = title;
  sheet.getCell('A1').font = { color: { argb: white }, size: 17, bold: true };
  sheet.getCell('A1').fill = fill(burgundy);
  sheet.getCell('A1').alignment = { vertical: 'middle', indent: 1 };
  if (visibleColumns > 1) sheet.mergeCells(2, 1, 2, visibleColumns);
  sheet.getRow(2).height = 32;
  sheet.getCell('A2').value = help;
  sheet.getCell('A2').font = { color: { argb: ink }, size: 11 };
  sheet.getCell('A2').alignment = { vertical: 'middle', indent: 1, wrapText: true };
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
  row.height = 22;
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
  const performance = formSheet(book, 'DESEMPEÑO', 'Desempeño estudiantil', 'Completa las celdas amarillas. Cada fila corresponde a un estudiante.', PERFORMANCE_HEADERS, [8, 39, 24, 10, 15, 15, 15, 17, 20, 29, 32], 10);
  performance.getColumn(11).hidden = true;
  performance.autoFilter = 'A4:K4';
  performance.views = [{ state: 'frozen', xSplit: 2, ySplit: HEADER_ROW, zoomScale: 90, showGridLines: false }];
  const incidents = formSheet(book, 'INCIDENCIAS', 'Registro de incidencias', 'Usa el mismo N.° de la hoja DESEMPEÑO. Agrega una fila por incidencia.', INCIDENT_HEADERS, [8, 31, 16, 49, 29, 29, 18]);
  const guide = formSheet(book, 'INSTRUCCIONES', 'Cómo llenar y cargar el Excel', 'Círculos de Estudios · Colegio Albert Einstein', ['Campo', 'Qué registrar'], [30, 115]);
  const categories = formSheet(book, 'CATEGORIAS', 'Categorías disciplinarias', 'La lista corresponde a los parámetros vigentes al descargar la plantilla.', ['Categoría'], [52]);

  const roster = state.students.filter(student => isReportApproved(student) && normalizeCohort(student.grade, student.section))
    .sort((a, b) => a.grade.localeCompare(b.grade, 'es') || a.section.localeCompare(b.section, 'es') || a.name.localeCompare(b.name, 'es'));
  const attendanceCount: ExcelJS.DataValidation = { type: 'whole', operator: 'between', allowBlank: true, formulae: [0, 10000], showErrorMessage: true, errorStyle: 'stop', errorTitle: 'Conteo inválido', error: 'Escribe un número entero de 0 a 10 000.' };
  const verified = choice('"Sí,No"');
  const performanceRows = Math.max(60, roster.length);
  for (let index = 0; index < performanceRows; index++) {
    const student = roster[index];
    const row = performance.addRow([index + 1, student?.name, student?.grade, student?.section]);
    if (student) row.getCell(11).value = student.id;
    styleEntryRow(row, 10, student ? 5 : 2);
  }
  const lastPerformanceRow = HEADER_ROW + performanceRows;
  validateRange(performance, `E5:H${lastPerformanceRow}`, attendanceCount);
  validateRange(performance, `I5:I${lastPerformanceRow}`, verified);
  validateRange(performance, `J5:J${lastPerformanceRow}`, choice(`"${DISCIPLINE_STATUSES.join(',')}"`));

  const disciplineTypes = state.settings.disciplineTypes;
  for (const category of disciplineTypes) styleEntryRow(categories.addRow([category.name]), 1, 2);
  if (disciplineTypes.length) book.definedNames.add(`CATEGORIAS!$A$5:$A$${HEADER_ROW + disciplineTypes.length}`, 'CategoriasDisciplina');
  const incidentRows = Math.max(80, roster.length);
  for (let index = 0; index < incidentRows; index++) {
    const row = incidents.getRow(HEADER_ROW + index + 1);
    styleEntryRow(row, 7, 1);
    row.getCell(3).numFmt = 'dd/mm/yyyy';
  }
  const lastIncidentRow = HEADER_ROW + incidentRows;
  validateRange(incidents, `A5:A${lastIncidentRow}`, { ...attendanceCount, formulae: [1, 10000], error: 'Escribe el N.° del alumno de DESEMPEÑO.' });
  if (disciplineTypes.length) validateRange(incidents, `B5:B${lastIncidentRow}`, choice('CategoriasDisciplina'));
  validateRange(incidents, `G5:G${lastIncidentRow}`, verified);

  const instructions = [
    ['Estudiante y N.°', 'Usa la plantilla descargada desde la aplicación para tener los alumnos con libreta confirmada. En la plantilla vacía, escribe los apellidos y nombres tal como figuran en la ficha, el grado y la sección. Conserva el N.° de cada alumno.'],
    ['Asistencia y puntualidad', 'Completa juntos los cuatro conteos. Días lectivos incluye los días eximidos. Escribe 0 cuando corresponda. Días asistidos no puede superar los días lectivos menos los eximidos. Ingresos puntuales no puede superar los días asistidos.'],
    ['Asistencia verificada', 'Selecciona Sí cuando hayas contrastado los conteos. Selecciona No si siguen en revisión.'],
    ['Sin incidencias', 'Selecciona esta opción después de revisar la disciplina del estudiante. Usa INCIDENCIAS cuando haya casos que registrar.'],
    ['Completo con incidencias', 'Selecciona esta opción cuando el registro esté completo y todas las incidencias estén verificadas.'],
    ['En revisión', 'Usa esta opción cuando falten por verificar incidencias. Las incidencias ingresadas se registran para revisión.'],
    ['Hoja INCIDENCIAS', 'Usa el N.° del estudiante, la categoría vigente, la fecha (dd/mm/aaaa) y una descripción. Agrega medidas o referencias cuando corresponda. Marca Sí en Incidencia verificada cuando hayas comprobado el caso.'],
    ['Celdas vacías', 'Deja vacíos los campos que quieras conservar en la ficha. Las incidencias existentes se conservan. Puedes agregar filas usando un N.° distinto para cada alumno en DESEMPEÑO.'],
    ['Cargar en la aplicación', 'Abre Desempeño en Excel, pulsa Cargar Excel, revisa los alumnos y elige Aplicar cambios. Luego consulta Desempeño en la ficha para la validación final.'],
  ];
  instructions.forEach(values => {
    const row = guide.addRow(values);
    styleEntryRow(row, 2, 3);
    row.height = 38;
    row.getCell(1).font = { bold: true, size: 11, color: { argb: burgundy } };
    row.getCell(2).fill = fill('FFFDFBFC');
  });
  return book;
}

export interface PerformanceRow { number: number; values: ExcelJS.CellValue[] }
export interface PerformanceWorkbookRows { performance: PerformanceRow[]; incidents: PerformanceRow[] }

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

  return { performance: rows('DESEMPEÑO', PERFORMANCE_HEADERS), incidents: rows('INCIDENCIAS', INCIDENT_HEADERS) };
}
