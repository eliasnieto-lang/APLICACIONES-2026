import type { CellValue } from 'exceljs';
import { calculateStudent } from './calculations.js';
import { DISCIPLINE_STATUSES, type PerformanceRow, type PerformanceWorkbookRows } from './performance-workbook.js';
import { isReportApproved, normalizeCohort } from './policy.js';
import { attendanceCountErrors, incidentRequiredFields } from './record-validation.js';
import type { AppState, Attendance, Incident, Settings, Student } from './types.js';

type IncidentDraft = Omit<Incident, 'id'> & { id?: string };
type WorkbookIncident = Omit<IncidentDraft, 'verified'> & { verified?: boolean; row: number };
type DisciplineDraft = { confirmed: boolean; incidents: IncidentDraft[] };
interface PerformanceChange {
  student: Student;
  attendance?: Attendance;
  discipline?: DisciplineDraft;
}

export interface PerformanceImportPreview {
  token: string;
  errors: string[];
  unchanged: number;
  students: { name: string; classroom: string; attendance: boolean; discipline: boolean; newIncidents: number }[];
}

const comparable = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es');
const referenceNumber = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
const incidentKey = ({ typeId, date, description }: Pick<Incident, 'typeId' | 'date' | 'description'>) => JSON.stringify([typeId, date, description.trim().normalize('NFC')]);

function cellText(value: CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === 'object' && 'richText' in value) return value.richText.map(part => part.text).join('').trim();
  if (typeof value === 'object' && 'hyperlink' in value) return value.text.trim();
  throw new Error('Usa valores escritos en las celdas. Revisa las fórmulas o valores inválidos de esta fila.');
}

function parsedRows(name: string, rows: PerformanceRow[], errors: string[]) {
  return rows.flatMap(({ number, values }) => {
    try { return [{ number, values: values.map(cellText) }]; }
    catch (error) {
      errors.push(`${name}, fila ${number} · ${(error as Error).message}`);
      return [];
    }
  });
}

function verifiedValue(value: string): boolean | undefined {
  if (!value) return undefined;
  const text = comparable(value);
  if (text === 'si') return true;
  if (text === 'no') return false;
  throw new Error('Selecciona Sí o No en la columna de verificación.');
}

function excelDate(value: string) {
  const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(value);
  return parts ? `${parts[3]}-${parts[2].padStart(2, '0')}-${parts[1].padStart(2, '0')}` : value;
}

function planAttendance(student: Student, settings: Settings, fields: string[], verification: string): Attendance | undefined {
  if (!fields.some(Boolean) && !verification) return undefined;
  const previous = student.attendance;
  const next = { ...previous };
  if (fields.some(Boolean)) {
    if (fields.some(value => !/^\d+$/.test(value) || Number(value) > 10000)) {
      throw new Error('Completa los cuatro conteos de asistencia con números enteros de 0 a 10 000.');
    }
    [next.required, next.exempted, next.attended, next.punctual] = fields.map(Number);
  }
  const [problem] = attendanceCountErrors(next);
  if (problem) throw new Error(problem);

  const countsChanged = next.required !== previous.required || next.exempted !== previous.exempted || next.attended !== previous.attended || next.punctual !== previous.punctual;
  next.validated = verifiedValue(verification) ?? (!countsChanged && previous.validated);
  if (verification && next.validated && calculateStudent({ ...student, attendance: next }, settings).ap === null) {
    throw new Error('Para verificar la asistencia, debe haber días exigibles y al menos un día asistido. Registra la excepción como pendiente.');
  }
  return countsChanged || next.validated !== previous.validated ? next : undefined;
}

function planDiscipline(student: Student, settings: Settings, status: string, rows: WorkbookIncident[]) {
  if (!status && !rows.length) return undefined;
  const state = DISCIPLINE_STATUSES.find(item => comparable(item) === comparable(status));
  if (status && !state) throw new Error('Selecciona un Estado de disciplina de la lista.');
  const previous = student.discipline;
  const incidents: IncidentDraft[] = [...previous.incidents];
  if (state === 'Sin incidencias' && (incidents.length || rows.length)) {
    throw new Error('Hay incidencias en la ficha o en el Excel. Revisa el registro antes de marcar Sin incidencias.');
  }
  const seen = new Set<string>();
  for (const { row, verified, ...incident } of rows) {
    const key = incidentKey(incident);
    const matches = incidents.flatMap((item, index) => incidentKey(item) === key ? [index] : []);
    if (seen.has(key) || matches.length > 1) throw new Error(`INCIDENCIAS, fila ${row} · La incidencia está repetida. Revisa las filas y la ficha.`);
    seen.add(key);
    const index = matches[0];
    if (index === undefined) {
      incidents.push({ ...incident, verified: verified ?? false });
      continue;
    }
    const existing = incidents[index];
    const measure = incident.measure || existing.measure;
    const evidence = incident.evidence || existing.evidence;
    const checked = verified ?? existing.verified;
    if (existing.measure !== measure || existing.evidence !== evidence || existing.verified !== checked) {
      incidents[index] = { ...existing, measure, evidence, verified: checked };
    }
  }
  if (incidents.length > 1000) throw new Error('Un alumno puede tener hasta 1 000 incidencias en la ficha.');
  if (state === 'Completo con incidencias' && (!incidents.length || incidents.some(item => !item.verified || incidentRequiredFields(item, settings.disciplineTypes).length))) {
    throw new Error('Para cerrar el registro, verifica todas las incidencias. Usa En revisión si quedan pendientes.');
  }
  const changed = incidents.length !== previous.incidents.length || incidents.some((item, index) => item !== previous.incidents[index]);
  const confirmed = state ? state !== 'En revisión' : !changed && previous.confirmed;
  return changed || confirmed !== previous.confirmed ? { confirmed, incidents } : undefined;
}

export function planPerformanceImport(state: AppState, workbook: PerformanceWorkbookRows) {
  const errors: string[] = [];
  const changes: PerformanceChange[] = [];
  const incidentGroups = new Map<string, WorkbookIncident[]>();

  for (const { number, values } of parsedRows('INCIDENCIAS', workbook.incidents, errors)) {
    if (!values.some(Boolean)) continue;
    const [ref, category, rawDate, description, measure, evidence, verification] = values;
    try {
      if (!referenceNumber(ref)) throw new Error('Escribe el N.° del alumno de la hoja DESEMPEÑO.');
      const matches = state.settings.disciplineTypes.filter(type => comparable(type.name) === comparable(category));
      const incident = { typeId: matches.length === 1 ? matches[0].id : '', date: excelDate(rawDate), description, measure, evidence, verified: verifiedValue(verification), row: number };
      const missing = incidentRequiredFields(incident, state.settings.disciplineTypes);
      if (missing.length) throw new Error(`Completa ${missing.join(', ')} con los datos de la incidencia y las categorías vigentes.`);
      if ([description, measure, evidence].some(value => value.length > 2000)) throw new Error('La descripción, medida y evidencia admiten hasta 2 000 caracteres cada una.');
      const group = incidentGroups.get(ref) ?? [];
      group.push(incident);
      incidentGroups.set(ref, group);
    } catch (error) { errors.push(`INCIDENCIAS, fila ${number} · ${(error as Error).message}`); }
  }

  const performance = parsedRows('DESEMPEÑO', workbook.performance, errors);
  const countsByNumber = new Map<string, number>();
  for (const { values: [ref] } of performance) countsByNumber.set(ref, (countsByNumber.get(ref) ?? 0) + 1);
  const studentsById = new Map(state.students.map(student => [student.id, student]));
  const studentsByNameAndClass = new Map<string, Student[]>();
  for (const student of state.students) {
    const classroom = normalizeCohort(student.grade, student.section)?.label;
    if (!classroom) continue;
    const key = JSON.stringify([comparable(student.name), classroom]);
    const matches = studentsByNameAndClass.get(key) ?? [];
    matches.push(student);
    studentsByNameAndClass.set(key, matches);
  }

  const seenNumbers = new Set<string>();
  const seenStudents = new Set<string>();
  let unchanged = 0;
  for (const { number, values } of performance) {
    const [ref, name, grade, section, lective, exempted, attended, punctual, verification, status, id] = values;
    const rows = incidentGroups.get(ref) ?? [];
    const fields = [lective, exempted, attended, punctual];
    if (!fields.some(Boolean) && !verification && !status && !rows.length) continue;
    seenNumbers.add(ref);
    try {
      if (!referenceNumber(ref) || countsByNumber.get(ref) !== 1) throw new Error('Usa un N.° entero positivo y distinto para cada alumno.');
      const classroom = normalizeCohort(grade, section)?.label;
      if (!name || !classroom) throw new Error('Completa los apellidos y nombres, el grado y la sección del alumno.');
      const matches = studentsByNameAndClass.get(JSON.stringify([comparable(name), classroom])) ?? [];
      const student = id ? studentsById.get(id) : matches.length === 1 ? matches[0] : undefined;
      if (!id && matches.length > 1) throw new Error('Hay alumnos con el mismo nombre y aula. Usa la plantilla descargada con los expedientes desde la aplicación.');
      if (!student || !matches.includes(student)) throw new Error('El nombre y aula no corresponden a un expediente de este espacio. Revisa la fila o descarga la plantilla con alumnos.');
      if (!isReportApproved(student)) throw new Error('Confirma la libreta de este alumno antes de importar el desempeño.');
      if (seenStudents.has(student.id)) throw new Error('Este alumno aparece en más de una fila de DESEMPEÑO.');
      seenStudents.add(student.id);
      const attendance = planAttendance(student, state.settings, fields, verification);
      const discipline = planDiscipline(student, state.settings, status, rows);
      if (attendance || discipline) changes.push({ student, attendance, discipline });
      else unchanged++;
    } catch (error) { errors.push(`DESEMPEÑO, fila ${number} · ${(error as Error).message}`); }
  }
  for (const [ref, rows] of incidentGroups) {
    if (!seenNumbers.has(ref)) errors.push(`INCIDENCIAS, fila ${rows[0].row} · El N.° ${ref} no aparece en DESEMPEÑO.`);
  }

  return { changes, errors, unchanged };
}

export function performancePreview(plan: ReturnType<typeof planPerformanceImport>, token: string): PerformanceImportPreview {
  return {
    token, errors: plan.errors, unchanged: plan.unchanged,
    students: plan.changes.map(({ student, attendance, discipline }) => ({
      name: student.name, classroom: normalizeCohort(student.grade, student.section)?.label ?? '',
      attendance: Boolean(attendance), discipline: Boolean(discipline),
      newIncidents: discipline?.incidents.filter(incident => !incident.id).length ?? 0,
    })),
  };
}

export function applyPerformanceImport(changes: PerformanceChange[]) {
  const snapshot = (value: unknown) => {
    const text = JSON.stringify(value);
    return text.length > 100000 ? `${text.slice(0, 99999)}…` : text;
  };
  for (const { student, attendance, discipline } of changes) {
    const date = new Date(Math.max(Date.now(), (Date.parse(student.updatedAt) || 0) + 1)).toISOString();
    const audit = (field: string, before: unknown, after: unknown) => student.history.push({
      id: globalThis.crypto.randomUUID(), date, field, before: snapshot(before), after: snapshot(after),
    });
    if (attendance) {
      audit('Asistencia importada desde Excel', student.attendance, attendance);
      student.attendance = attendance;
    }
    if (discipline) {
      const saved = { confirmed: discipline.confirmed, incidents: discipline.incidents.map(item => ({ ...item, id: item.id ?? globalThis.crypto.randomUUID() })) };
      audit('Disciplina importada desde Excel', student.discipline, saved);
      student.discipline = saved;
    }
    student.validated.performance = false;
    student.updatedAt = date;
  }
}
