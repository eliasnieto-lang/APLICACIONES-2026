import { ACADEMIC_CONTEST_TYPE, contestRequiredFields, isAcademicContest } from './contests.js';
import { normalizeContestText, type ContestSource } from './contest-workbook.js';
import { isReportApproved, normalizeCohort } from './policy.js';
import type { AppState, Commitment, Student } from './types.js';

interface RosterEntry { id: string; name: string; classroom: string }
interface ContestPreviewRow {
  reference: string;
  originalName: string;
  sourceClassroom: string;
  contest: string;
  result: string;
  note: string;
  missing: string[];
  candidates: string[];
  suggested: string | null;
  reason: string;
  alreadySaved: boolean;
  identityLocked: boolean;
}
export interface ContestPreview { token: string; roster: RosterEntry[]; rows: ContestPreviewRow[] }
export interface ContestImportResult { added: number; completed: number; unchanged: number }

const connectors = new Set(['de', 'del', 'la', 'las', 'los', 'y']);
const nameWords = (value: string) => (normalizeContestText(value.replace(/\([^)]*\)/g, ' ')).match(/[a-z]{2,}/g) ?? []).filter(word => !connectors.has(word));

// One insertion, omission, substitution or adjacent transposition in a name token.
function nearWord(left: string, right: string) {
  if (Math.min(left.length, right.length) < 4 || Math.abs(left.length - right.length) > 1) return false;
  if (left.length !== right.length) {
    const [short, long] = left.length < right.length ? [left, right] : [right, left];
    const first = [...short].findIndex((char, index) => char !== long[index]);
    return first < 0 || short.slice(first) === long.slice(first + 1);
  }
  const differences = [...left].flatMap((char, index) => char === right[index] ? [] : [index]);
  const [first, second] = differences;
  return differences.length === 1 || (differences.length === 2 && second === first + 1 && left[first] === right[second] && left[second] === right[first]);
}

function nameMatch(words: string[], student: string[]) {
  const unused = new Set(student.keys());
  const unmatched = words.filter(word => {
    const index = [...unused].find(index => student[index] === word);
    if (index === undefined) return true;
    unused.delete(index);
    return false;
  });
  const exact = words.length - unmatched.length;
  const bothSurnames = student.length >= 2 && !unused.has(0) && !unused.has(1);
  const oneSurname = student.length >= 2 && (!unused.has(0) || !unused.has(1));
  let approximate = 0;
  for (const word of unmatched) {
    const matches = [...unused].filter(index => nearWord(word, student[index]));
    if (matches.length !== 1) continue;
    approximate++;
    unused.delete(matches[0]);
  }
  if (exact + approximate < Math.min(words.length, 2)) return null;
  const full = exact === words.length && exact === student.length;
  const strong = words.length >= 2 && (full || (exact + approximate === words.length && approximate <= 1 && (bothSurnames || (oneSurname && exact >= 2 && approximate === 1))));
  const score = exact * 6 + approximate * 2 + (bothSurnames ? 4 : 0) + (full ? 4 : 0);
  return { full, strong, score, approximate };
}

function rosterStudents(state: AppState) {
  return state.students.filter(student => isReportApproved(student) && normalizeCohort(student.grade, student.section))
    .map(student => ({ student, words: nameWords(student.name), cohort: normalizeCohort(student.grade, student.section)! }));
}

function matchContest(source: ContestSource, roster: ReturnType<typeof rosterStudents>) {
  const words = nameWords(source.originalName);
  const ranked = words.length ? roster.flatMap(entry => {
    const match = nameMatch(words, entry.words);
    return match ? [{ ...match, id: entry.student.id, sameClassroom: (!source.grade || entry.cohort.grade === source.grade) && (!source.section || entry.cohort.section === source.section) }] : [];
  }).sort((a, b) => b.score - a.score) : [];
  const inClassroom = ranked.filter(candidate => candidate.sameClassroom);
  const [best] = inClassroom;
  const strongMatches = inClassroom.filter(candidate => candidate.strong);
  const gradeConflict = ranked.some(candidate => candidate.full && !candidate.sameClassroom && (!best || !best.full));
  const suggested = !source.reviewIdentity && !gradeConflict && best?.strong && strongMatches.length === 1 ? best.id : null;
  const candidates = (gradeConflict ? ranked : [...inClassroom, ...ranked.filter(candidate => !candidate.sameClassroom)]).slice(0, 7).map(candidate => candidate.id);
  let reason = 'Revisa la coincidencia antes de elegir el alumno.';
  if (suggested) reason = best.full ? 'Nombre completo coincidente' : best.approximate ? 'Apellidos coincidentes y variante de escritura' : 'Apellidos coincidentes con nombre parcial';
  else if (!candidates.length) reason = 'Sin coincidencias en las libretas confirmadas';
  else if (source.reviewIdentity || gradeConflict || !inClassroom.length) reason = 'El nivel o el aula de la fuente requiere revisión';
  else if (words.length === 1) reason = 'La fuente trae un solo nombre o apellido';
  else if (strongMatches.length > 1) reason = 'Varios alumnos coinciden';
  return { candidates, suggested, reason };
}

const recordId = (source: ContestSource) => `concurso-excel-${source.reference}`;

function importedRecords(state: AppState) {
  const records = new Map<string, { student: Student; contest: Commitment }>();
  for (const student of state.students) {
    for (const contest of student.institutional) {
      if (contest.id.startsWith('concurso-excel-')) records.set(contest.id, { student, contest });
    }
  }
  return records;
}

function withMissingDetails(record: Commitment, source: ContestSource): Commitment | null {
  if ((!record.date && source.event.date) || (!record.scope && source.event.scope)) {
    return { ...record, date: record.date || source.event.date, scope: record.scope ?? source.event.scope, validated: false };
  }
  return null;
}

export function previewContests(state: AppState, sources: ContestSource[], token: string): ContestPreview {
  const roster = rosterStudents(state);
  const rosterIds = new Set(roster.map(({ student }) => student.id));
  const saved = importedRecords(state);
  return {
    token,
    roster: roster.map(({ student, cohort }) => ({ id: student.id, name: student.name, classroom: cohort.label })),
    rows: sources.map(source => {
      const imported = saved.get(recordId(source));
      const editable = Boolean(imported && rosterIds.has(imported.student.id) && withMissingDetails(imported.contest, source));
      const match = imported ? {
        candidates: [imported.student.id], suggested: editable ? imported.student.id : null,
        reason: editable ? 'Listo para completar datos del concurso' : 'Este logro ya está registrado',
      } : matchContest(source, roster);
      const missing = contestRequiredFields({
        eventType: ACADEMIC_CONTEST_TYPE, scope: imported?.contest.scope ?? source.event.scope,
        date: imported?.contest.date || source.event.date, placement: source.result,
      });
      return {
        reference: source.reference, originalName: source.originalName,
        sourceClassroom: [source.grade, source.section].filter(Boolean).join(' · '), contest: source.event.name,
        result: source.result, note: source.note, alreadySaved: Boolean(imported && !editable), identityLocked: Boolean(imported), missing, ...match,
      };
    }),
  };
}

export function applyContestImport(state: AppState, sources: ContestSource[], rawSelections: unknown): ContestImportResult {
  if (typeof rawSelections !== 'string' || rawSelections.length > 3_000_000) throw new Error('Revisa los alumnos seleccionados.');
  const choices: unknown = JSON.parse(rawSelections);
  if (!Array.isArray(choices) || !choices.length || choices.length > sources.length) throw new Error('Selecciona al menos un logro para guardar.');
  const sourceById = new Map(sources.map(source => [source.reference, source]));
  const students = new Map(rosterStudents(state).map(({ student }) => [student.id, student]));
  const saved = importedRecords(state);
  const changed = new Map<Student, Commitment[]>();
  const applied = new Set<string>();
  const result = { added: 0, completed: 0, unchanged: 0 };
  for (const selection of choices) {
    if (!Array.isArray(selection) || selection.length !== 2) throw new Error('Revisa los alumnos seleccionados.');
    const [reference, id] = selection;
    const source = sourceById.get(reference);
    const student = students.get(id);
    if (!source || !student || applied.has(reference)) throw new Error('Revisa los alumnos seleccionados y confirma sus libretas.');
    applied.add(reference);
    const contestId = recordId(source);
    const imported = saved.get(contestId);
    const records = changed.get(student) ?? [...student.institutional];
    if (imported) {
      if (imported.student !== student) throw new Error('Este logro ya está asignado a otro expediente. Revisa su ficha.');
      const updated = withMissingDetails(imported.contest, source);
      if (updated) {
        records[records.findIndex(record => record.id === contestId)] = updated;
        changed.set(student, records);
        result.completed++;
      } else result.unchanged++;
      continue;
    }
    const duplicate = records.some(record => isAcademicContest(record)
      && normalizeContestText(record.name) === normalizeContestText(source.event.name)
      && normalizeContestText(record.placement ?? '') === normalizeContestText(source.result)
      && (!record.date || !source.event.date || record.date === source.event.date));
    if (duplicate) { result.unchanged++; continue; }
    if (records.length >= 2000) throw new Error('Un expediente alcanzó el límite de registros institucionales.');
    records.push({
      id: contestId, eventType: ACADEMIC_CONTEST_TYPE, name: source.event.name,
      date: source.event.date, scope: source.event.scope, placement: source.result,
      required: true, status: 'fulfilled', validated: false,
      justification: [source.originalName !== student.name ? `La fuente registra el nombre ${source.originalName}.` : '', source.note].filter(Boolean).join('\n'),
      evidence: [...new Set([source.source, source.event.source].filter(Boolean))].join('\n').slice(0, 2000),
    });
    changed.set(student, records);
    result.added++;
  }
  const snapshot = (records: Commitment[]) => JSON.stringify(records).slice(0, 100000);
  for (const [student, records] of changed) {
    const date = new Date(Math.max(Date.now(), (Date.parse(student.updatedAt) || 0) + 1)).toISOString();
    student.history.push({ id: globalThis.crypto.randomUUID(), date, field: 'Concursos importados desde Excel', before: snapshot(student.institutional), after: snapshot(records) });
    student.institutional = records;
    student.noContestParticipation = false;
    student.validated.commitment = false;
    student.updatedAt = date;
  }
  return result;
}
