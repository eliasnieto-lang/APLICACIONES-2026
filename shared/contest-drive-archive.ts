import ExcelJS from 'exceljs';
import { unzipSync } from 'fflate';
import { buildContestWorkbook, normalizeContestText, type ContestEvent, type ContestSource } from './contest-workbook.js';

type WorkbookSource = { file: string; key: string; event: ContestEvent; layout?: 'qualification' | 'medals' };

function contest(name: string, scope?: ContestEvent['scope'], date = '', source = ''): ContestEvent {
  return { name, scope, date, source };
}

const sanMiguel = contest('II Concurso Regional de Conocimientos · Aquiles Egúsquiza Ramírez', 'regional');
const libertyResults = 'https://cll.edu.pe/wp-content/uploads/2026/08/RESULTADOS-LIBERTANO-SECUNDARIA-PRIVADOS.pdf';
const sources: WorkbookSource[] = [
  { file: 'CLASIFICADOS CONAMAT LIMA.xlsx', key: 'conamat', layout: 'qualification', event: contest('XXV CONAMAT 2026 · Clasificación a Lima', 'national', '', 'https://www.conamat.edu.pe/concurso/') },
  { file: 'XX OLIMPIADA NACIONAL DE MATEMÁTICAS.xlsx', key: 'honores', event: contest('XX Olimpiada Nacional de Matemática · Honores', 'national') },
  { file: 'ganadores del concurso de maria zuxiliadora 2026 - copia.xlsx', key: 'auxiliadora', event: contest('XIII Olimpiada de Matemática María Auxiliadora 2026') },
  { file: 'GAUS.xlsx', key: 'gauss', event: contest('XII Concurso Nacional Gauss 2026', 'national') },
  { file: 'GANADORES COLEGIO INTERGAL.xlsx', key: 'oreci', event: contest('VII ORECI · Colegio Integral') },
  { file: 'libertaddd.xlsx', key: 'libertad', event: contest('IV Concurso de Conocimientos «Sabiduría en Libertad»', undefined, '2026-08-22', 'https://cll.edu.pe/iv-concurso-de-conocimientos-2026/') },
  { file: 'CONCURSO DE SANTA ROSA DE VITERBO.xlsx', key: 'viterbo', event: contest('IV Concurso Franciscano de Conocimientos · Santa Rosa de Viterbo', undefined, '2026-07-18', 'https://es.scribd.com/document/1077688331/Bases-y-Temario-y-Caratula-Santa-Rosa-de-Viterbo') },
  { file: 'GANADORES DEL COCNURSO NOBEX.xlsx', key: 'novex', event: contest('V Concurso Nacional de Matemática NOVEX 2026', 'national') },
  { file: 'GANADORES DE SANTO TOMAS DE AQUINO .xlsx', key: 'ohma', event: contest('VII OHMA 2026 · Santo Tomás de Aquino') },
  { file: 'FINAL.xlsx', key: 'canguro', layout: 'medals', event: contest('Canguro Matemático 2026 · Ronda de Ganadores', undefined, '2026-05-30', 'https://binariacompetencias.com/documents/reglamento2026.pdf') },
  { file: 'CONCURSO SAN MARTIN DE PORRES.xlsx', key: 'sanmartin', event: contest('VII Concurso Nacional de Matemática · Toribio Giraldo Palacios', 'national', '2026-09-05', 'https://www.findglocal.com/PE/Huaraz/694653550671158/San-Mart%C3%ADn-de-Porres-Huaraz') },
  { file: 'II CONCURSO REGIONAL DE CONCOCIMIENTOS - SAN MIGUEL DE ARCANGEL.xlsx', key: 'sanmiguel', event: sanMiguel },
  { file: 'PEDRO NOLASCO.xlsx', key: 'nolasco', event: contest('VII Olimpiada Nacional de Matemática · Róger Ponce Rodríguez', 'national', '', 'https://pedronolasco-cristoamigo.edu.pe/resultados-vii-olimpiada.html') },
  { file: 'COLEGIO SAN MIGUEL DE ARCANGEL.xlsx', key: 'sanmiguel-colegio', event: sanMiguel },
  { file: 'GANADORES DEL COCNRUSO ALFRED NOBEL.xlsx', key: 'nobel', event: contest('III Olimpiada Nacional de Matemática ONEL 2026 · Alfred Nobel', 'national', '2026-09-05', 'https://www.studocu.com/pe/document/universidad-cesar-vallejo/matematica-basica/bases-y-temario-de-la-olimpiada-nacional-de-matematica-onel-2026/171463105') },
  { file: 'SANTA ROSA DE CATAC.xlsx', key: 'catac', event: contest('XXIV Olimpiada Nacional de Conocimientos · Santa Rosa de Catac', 'national') },
];

const archiveLimit = 150 * 1024 * 1024;
const workbookLimit = 2 * 1024 * 1024;
const basename = (path: string) => path.split('/').at(-1) ?? '';
const normalizedFile = (path: string) => normalizeContestText(basename(path)).replace(/\s*(?:\(\d+\)\s*)?\.xlsx$/, '.xlsx');
const sourceByFile = new Map(sources.map(source => [normalizedFile(source.file), source]));
const plainName = (name: string) => name.replace(/\([^)]*\)/g, ' ').trim().replace(/\s+/g, ' ').replace(/[\s),;]+$/, '');
const gradePrefixes = ['primer', 'segund', 'tercer', 'cuart', 'quint'];
const readGrade = (value: string) => {
  const text = normalizeContestText(value);
  return /^([1-5])(?!\d)/.exec(text)?.[1] || String(gradePrefixes.findIndex(prefix => text.startsWith(prefix)) + 1 || '');
};

function readPlacement(value: string) {
  const normalized = normalizeContestText(value);
  const place = Number(/^(\d{1,2})(?!\d)/.exec(normalized)?.[1]) || gradePrefixes.findIndex(prefix => normalized.startsWith(prefix)) + 1;
  return place ? `${place}.${place === 1 || place === 3 ? 'er' : 'º'} puesto` : value;
}

function readSection(grade: string, classroom: string, campus: string) {
  if (/^[a-z]$/i.test(classroom)) return classroom.toUpperCase();
  for (const value of [classroom, campus]) {
    const match = /^([1-5])[°º.\s]*["'“”]?\s*([a-z])\s*["'“”]?$/i.exec(value);
    if (match?.[1] === grade) return match[2].toUpperCase();
  }
  return '';
}

// The organizer corroborated both grade corrections in this exact workbook.
async function hasVerifiedLibertyGrades(source: WorkbookSource, data: Uint8Array) {
  if (source.key !== 'libertad' || !globalThis.crypto?.subtle) return false;
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(data).buffer);
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return hash === 'b2b03e32baef734a22d343140b5b2e07ced86a22d12625d0dff2a53cd6d36bf1';
}

async function readResults(source: WorkbookSource, path: string, data: Uint8Array<ArrayBufferLike>) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(new Uint8Array(data).buffer);
  const specialLayout = source.layout !== undefined;
  const sheet = book.getWorksheet(specialLayout ? 'Hoja1' : 'SECUNDARIA');
  if (!sheet) throw new Error('La planilla no contiene la hoja de resultados esperada.');
  const headers = sheet.getRow(3);
  if (source.layout !== 'qualification' && normalizeContestText(headers.getCell(2).text) !== (specialLayout ? 'apellidos' : 'apellidos y nombres')) {
    throw new Error('La planilla no tiene los encabezados esperados de los resultados.');
  }
  const verifiedLiberty = await hasVerifiedLibertyGrades(source, data);
  const rows: ContestSource[] = [];
  let qualificationGrade = '';
  sheet.eachRow((row, number) => {
    const value = (column: number) => row.getCell(column).text.trim().replace(/\s+/g, ' ');
    let name = value(2);
    let rawGrade = value(3);
    let result = readPlacement(value(4));
    let section = '';
    const notes: string[] = [];
    if (source.layout === 'qualification') {
      const heading = value(1) || name;
      if (typeof row.getCell(1).value !== 'number') {
        if (/primari|secundar/.test(normalizeContestText(heading))) qualificationGrade = heading;
        return;
      }
      if (!name || !normalizeContestText(qualificationGrade).includes('secund')) return;
      rawGrade = qualificationGrade;
      result = 'Clasificado a Lima';
      if (normalizeContestText(name).includes('virtual')) notes.push('Modalidad virtual indicada en la lista.');
    } else if (source.layout === 'medals') {
      rawGrade = value(4);
      if (number <= 3 || typeof row.getCell(1).value !== 'number' || !name || !normalizeContestText(rawGrade).includes('secund') || !value(5)) return;
      name = `${name} ${value(3)}`;
      result = `Medalla de ${value(5).replace(/^[- ]+|[- ]+$/g, '').toLowerCase()}`;
      notes.push('El resultado final enumera la medalla y deja pendiente el alcance del reconocimiento.');
    } else {
      if (number <= 3 || !name || !result) return;
      section = readSection(readGrade(rawGrade), value(6), value(5));
      const merit = value(7);
      if (merit && !/lo tiene|lo entreg|verificar/.test(normalizeContestText(merit))) notes.push(`Mérito o premio consignado ${merit}.`);
    }
    const grade = readGrade(rawGrade);
    if (!grade) throw new Error(`Revisa el grado de secundaria de la fila ${number}.`);
    const corrected = verifiedLiberty && (number === 7 || number === 8) && grade === '4';
    const reviewIdentity = normalizeContestText(rawGrade).includes('primari') && !corrected;
    if (corrected) notes.push('Los resultados oficiales confirman cuarto de secundaria y el puesto indicado en la planilla.');
    if (reviewIdentity) notes.push(`La hoja indica Secundaria y el grado dice «${rawGrade}». Confirma el nivel al elegir el alumno.`);
    const location = `${basename(path)} · ${sheet.name}, fila ${number}`;
    rows.push({
      reference: `${source.key}-${number}`, originalName: plainName(name), grade, section, event: source.event, result,
      source: corrected ? `${location}\n${libertyResults}` : location,
      note: notes.join(' '), reviewIdentity,
    });
  });
  return rows;
}

export async function prepareContestDriveArchive(archive: Blob) {
  if (archive.size > archiveLimit) throw new Error('El ZIP supera 150 MB. Descarga las planillas Excel de concursos juntas en un ZIP.');
  const recognized = new Map<WorkbookSource, string>();
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(await archive.arrayBuffer()), { filter: entry => {
      const format = sourceByFile.get(normalizedFile(entry.name));
      if (!format || entry.name.startsWith('__MACOSX/')) return false;
      if (recognized.has(format)) throw new Error(`El ZIP contiene más de una copia de ${format.file}.`);
      if (entry.originalSize > workbookLimit) throw new Error(`La planilla ${format.file} supera 2 MB.`);
      recognized.set(format, entry.name);
      return true;
    } });
  } catch (error) {
    throw new Error(`Revisa el ZIP de Drive. ${error instanceof Error ? error.message : ''}`);
  }
  const merged = new Map<string, ContestSource>();
  for (const source of sources) {
    const path = recognized.get(source);
    if (!path) continue;
    let rows;
    try { rows = await readResults(source, path, files[path]); }
    catch (error) { throw new Error(`${basename(path)} · ${(error as Error).message}`); }
    for (const row of rows) {
      const nameKey = normalizeContestText(row.originalName).match(/[a-z]+/g)?.join(' ');
      const key = JSON.stringify([row.event.name, nameKey, row.grade, normalizeContestText(row.result)]);
      const duplicate = merged.get(key);
      if (duplicate) duplicate.source += `\n${row.source}`;
      else merged.set(key, row);
    }
  }
  if (!merged.size) throw new Error('El ZIP no contiene planillas reconocidas con logros de secundaria. Descarga la carpeta de concursos desde Drive.');
  return buildContestWorkbook([...merged.values()]).xlsx.writeBuffer();
}
