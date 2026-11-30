import ExcelJS from 'exceljs';
import { CONTEST_SCOPE_OPTIONS, isValidContestDate, type ContestScope } from './contests.js';
import { normalizeCohort } from './policy.js';
import { cellText, excelDate } from './workbook-cells.js';

const HEADER_ROW = 4;
const EVENT_HEADERS = ['Concurso', 'Alcance', 'Fecha', 'Fuente'];
const RESULT_HEADERS = ['Apellidos y nombres', 'Grado', 'Sección', 'Concurso', 'Logro', 'Fuente', 'Observación', 'Revisar identidad', 'Referencia'];

export interface ContestEvent {
  name: string;
  scope?: ContestScope;
  date: string;
  source: string;
}

export interface ContestSource {
  reference: string;
  originalName: string;
  grade: string;
  section: string;
  event: ContestEvent;
  result: string;
  source: string;
  note: string;
  reviewIdentity: boolean;
}

export const normalizeContestText = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');

export function buildContestWorkbook(results: ContestSource[]) {
  const book = new ExcelJS.Workbook();
  const log = book.addWorksheet('LOGROS');
  const events = book.addWorksheet('CONCURSOS');
  log.getRow(HEADER_ROW).values = RESULT_HEADERS;
  events.getRow(HEADER_ROW).values = EVENT_HEADERS;
  const calendar = new Map(results.map(row => [row.event.name, row.event]));
  for (const event of calendar.values()) events.addRow([event.name, event.scope, event.date, event.source]);
  for (const row of results) {
    log.addRow([row.originalName, row.grade, row.section, row.event.name, row.result, row.source, row.note, row.reviewIdentity ? 'Sí' : '', row.reference]);
  }
  return book;
}

export async function readContestWorkbook(data: ArrayBuffer): Promise<ContestSource[]> {
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(data); }
  catch { throw new Error('No se pudo leer el archivo de concursos en formato Excel (.xlsx).'); }

  function readRows(sheetName: string, headers: string[], visit: (values: string[], row: number) => void) {
    const sheet = book.getWorksheet(sheetName);
    if (!sheet || headers.some((label, index) => sheet.getRow(HEADER_ROW).getCell(index + 1).text.trim() !== label)) {
      throw new Error(`Usa el Excel consolidado y conserva los encabezados de la hoja ${sheetName}.`);
    }
    sheet.eachRow((row, number) => {
      if (number <= HEADER_ROW) return;
      try {
        const values = headers.map((_, index) => cellText(row.getCell(index + 1).value));
        if (values.some(Boolean)) visit(values, number);
      } catch (error) { throw new Error(`${sheetName}, fila ${number} · ${(error as Error).message}`); }
    });
  }

  const events = new Map<string, ContestEvent>();
  readRows('CONCURSOS', EVENT_HEADERS, ([name, level, rawDate, source]) => {
    const key = normalizeContestText(name);
    if (!key || events.has(key)) throw new Error('Cada concurso necesita un nombre único.');
    const normalizedLevel = normalizeContestText(level);
    const scope = CONTEST_SCOPE_OPTIONS.find(option => normalizedLevel === option.value || normalizedLevel === normalizeContestText(option.label))?.value;
    if (level && !scope) throw new Error('Usa Local, Regional o Nacional para indicar el alcance.');
    const date = excelDate(rawDate);
    if (date && !isValidContestDate(date)) throw new Error('Revisa la fecha del concurso.');
    if (name.length > 200 || source.length > 1000) throw new Error('El nombre o la fuente del concurso es demasiado largo.');
    events.set(key, { name, scope, date, source });
  });

  const results: ContestSource[] = [];
  const references = new Set<string>();
  readRows('LOGROS', RESULT_HEADERS, ([originalName, rawGrade, rawSection, contest, result, source, note, review, reference]) => {
    if (results.length >= 10000) throw new Error('El archivo admite hasta 10 000 logros.');
    const event = events.get(normalizeContestText(contest));
    if (!event || !originalName || !result) throw new Error('Completa el nombre del alumno, el concurso y el resultado documentado.');
    if (!/^[A-Za-z0-9_.-]{1,100}$/.test(reference) || references.has(reference)) throw new Error('Conserva una referencia distinta para cada logro en LOGROS.');
    if (originalName.length > 200 || result.length > 1000 || source.length > 1000 || note.length > 1200) throw new Error('El nombre, resultado, fuente u observación es demasiado largo.');
    const section = rawSection.toUpperCase();
    const grade = rawGrade ? normalizeCohort(rawGrade, section || 'A')?.grade : '';
    if (grade === undefined || (section && !/^[A-Z]$/.test(section))) throw new Error('Escribe un grado de secundaria y una sección válida, cuando estén indicados en la fuente.');
    const flag = normalizeContestText(review);
    if (flag && flag !== 'si' && flag !== 'no') throw new Error('Usa Sí o No en Revisar identidad.');
    references.add(reference);
    results.push({ reference, originalName, grade, section, event, result, source, note, reviewIdentity: flag === 'si' });
  });
  if (!results.length) throw new Error('El Excel todavía no contiene logros para importar.');
  return results;
}
