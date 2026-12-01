import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateStudent, rankStudents } from '../shared/calculations';
import { createStudent, defaultSettings } from '../shared/defaults';
import { ACADEMIC_CONTEST_TYPE, CONTEST_SCOPE_OPTIONS, contestPoints, contestRequiredFields, isAcademicContest, isValidContestDate } from '../shared/contests';
import type { Commitment, Settings, Student } from '../shared/types';

const contest = (patch: Partial<Commitment> = {}): Commitment => ({
  id: 'concurso-1', eventType: ACADEMIC_CONTEST_TYPE, scope: 'local', date: '2027-06-12', placement: '3.er puesto',
  name: '', required: false, status: 'fulfilled', justification: '', evidence: '', validated: true, ...patch,
});
const legacy = (patch: Partial<Commitment> = {}): Commitment => ({
  id: 'anterior-1', name: 'Concurso académico', date: '2027-06-12', required: true,
  status: 'fulfilled', justification: '', evidence: 'Acta de asistencia', validated: true, ...patch,
});
const settings = (): Settings => ({ ...structuredClone(defaultSettings), criteriaApproved: true });
const complete = (config = settings()): Student => {
  const student = createStudent({ code: '001', name: 'Estudiante de prueba', grade: '3', section: 'F' }, config);
  student.academic.forEach(area => { area.grades = area.grades.map(() => ['A', 'A', 'A']); area.validated = true; });
  student.attendance = { required: 100, exempted: 0, attended: 100, punctual: 100, validated: true };
  student.discipline = { confirmed: true, incidents: [] };
  student.institutional = [contest()];
  student.family = [legacy({ id: 'familia-1', name: 'Reunión de familias' })];
  student.validated = { academic: true, performance: true, commitment: true };
  student.pdfIds = ['libreta-prueba'];
  student.reportApproval = { pdfId: 'libreta-prueba', approvedAt: '2027-08-12T12:00:00.000Z' };
  return student;
};

test('La escala distingue concursos locales, regionales y nacionales sobre 100', () => {
  assert.deepEqual(defaultSettings.activityTypes, ['CONCURSOS ACADÉMICOS']);
  assert.deepEqual(CONTEST_SCOPE_OPTIONS.map(option => option.points), [60, 70, 100]);
  const config = settings();
  for (const option of CONTEST_SCOPE_OPTIONS) {
    const student = complete(config);
    student.institutional[0].scope = option.value;
    const result = calculateStudent(student, config);
    assert.equal(contestPoints(student.institutional[0]), option.points);
    assert.equal(result.participation, option.points);
    assert.equal(result.c, .7 * option.points + .3 * 100);
    assert.equal(result.pc, 100);
    assert.equal(result.eligible, true);
  }
});

test('Solo clasificación, fecha y ubicación son obligatorias para validar un concurso nuevo', () => {
  const config = settings();
  const student = complete(config);
  student.institutional[0] = contest({ required: false, status: 'pending', name: '', evidence: '', justification: '', representingSchool: false });
  assert.deepEqual(contestRequiredFields(student.institutional[0]), []);
  const before = structuredClone(student);
  const result = calculateStudent(student, config);
  assert.equal(result.participation, 60);
  assert.equal(result.pc, 100);
  assert.equal(result.eligible, true);
  assert.ok(result.pending.every(message => !/falta evidencia|falta justificación|registro sin nombre/.test(message)));
  assert.deepEqual(student, before);
});

test('Un solo campo obligatorio ausente o una fecha imposible mantiene el concurso pendiente', () => {
  const config = settings();
  for (const patch of [
    { scope: undefined }, { date: '' }, { date: '2027-02-29' }, { date: '2027-04-31' }, { placement: '   ' },
  ] satisfies Partial<Commitment>[]) {
    const student = complete(config);
    student.institutional[0] = contest(patch);
    const result = calculateStudent(student, config);
    assert.ok(contestRequiredFields(student.institutional[0]).length > 0);
    assert.equal(result.participation, null);
    assert.equal(result.c, null);
    assert.ok(result.pc < 100);
    assert.equal(result.eligible, false);
    assert.deepEqual(rankStudents([student], config), []);
  }
  assert.equal(isValidContestDate('2028-02-29'), true);
  assert.equal(isValidContestDate('2027-2-12'), false);
  assert.equal(isValidContestDate('fecha'), false);
  assert.equal(contestPoints({ scope: undefined }), null);
  assert.deepEqual(contestRequiredFields(contest({ eventType: undefined })), ['tipo de evento (local, regional o nacional)']);
});

test('PI usa el mejor concurso; añadir participaciones menores no reduce ni acumula el puntaje', () => {
  const config = settings();
  const student = complete(config);
  student.institutional = [contest({ scope: 'regional' }), contest({ id: 'local-2' }), contest({ id: 'local-3' })];
  assert.equal(calculateStudent(student, config).participation, 70);
  student.institutional.push(contest({ id: 'nacional', scope: 'national' }));
  assert.equal(calculateStudent(student, config).participation, 100);
  student.institutional = student.institutional.filter(record => record.scope === 'local');
  assert.equal(calculateStudent(student, config).participation, 60);
});

test('El puntaje de concurso completo es provisional hasta validar los registros y el ámbito C', () => {
  const config = settings();
  const student = complete(config);
  student.institutional.push(contest({ id: 'nacional', scope: 'national', validated: false }));
  let result = calculateStudent(student, config);
  assert.equal(result.participation, 100);
  assert.equal(result.c, 100);
  assert.ok(result.pc < 100);
  assert.equal(result.eligible, false);
  student.institutional[1].validated = true;
  student.validated.commitment = false;
  result = calculateStudent(student, config);
  assert.equal(result.pc, 100);
  assert.equal(result.eligible, false);
});

test('La no participación registrada vale 40 puntos incluso en un concurso nacional', () => {
  const config = settings();
  const student = complete(config);
  student.institutional.push(contest({ id: 'nacional-incumplido', scope: 'national', status: 'missed' }));
  assert.equal(calculateStudent(student, config).participation, 60);
  student.institutional = [student.institutional[1]];
  const result = calculateStudent(student, config);
  assert.equal(result.participation, 40);
  assert.equal(result.c, 58);
  assert.equal(result.eligible, true);
});

test('El ranking distingue la ausencia confirmada de la participación con el mismo compromiso familiar', () => {
  const config = settings();
  config.naPolicy = 'other_component';
  config.naPolicyApproved = true;
  const local = complete(config);
  const regional = complete(config);
  regional.institutional[0].scope = 'regional';
  const national = complete(config);
  national.institutional[0].scope = 'national';
  const withoutContests = complete(config);
  withoutContests.institutional = [];
  withoutContests.noContestParticipation = true;
  const absent = complete(config);
  absent.institutional = [
    contest({ status: 'justified' }),
    contest({ id: 'no-aplica', scope: 'national', status: 'na' }),
  ];
  const ranked = rankStudents([absent, regional, withoutContests, local, national], config);
  assert.deepEqual(ranked.map(({ result, position }) => [result.participation, Math.round(result.c!), position]), [
    [100, 100, 1], [70, 79, 2], [60, 72, 3], [40, 58, 4], [40, 58, 4],
  ]);
  assert.equal(calculateStudent(absent, config).participationNA, false);
});

test('Un concurso sin completar conserva el puntaje provisional de otro concurso registrado', () => {
  const config = settings();
  const student = complete(config);
  student.institutional = [
    contest({ scope: 'regional' }),
    contest({ id: 'incompleto', scope: 'national', date: '', validated: false }),
    contest({ id: 'sin-participacion', scope: 'national', status: 'na' }),
  ];
  const result = calculateStudent(student, config);
  assert.equal(result.participation, 70);
  assert.equal(result.c, null);
  assert.equal(result.eligible, false);
  student.institutional = student.institutional.slice(1);
  assert.equal(calculateStudent(student, config).participation, null);
  student.institutional[0].date = '2027-06-12';
  assert.equal(calculateStudent(student, config).participation, 100);
});

test('Un compromiso familiar conserva sus campos mínimos con evidencia y justificación opcionales', () => {
  const config = settings();
  const student = complete(config);
  // Even a typed-looking entry in the family array follows family rules.
  student.family = [contest({ id: 'familia', name: 'Reunión familiar', required: true })];
  const result = calculateStudent(student, config);
  assert.equal(result.participation, 60);
  assert.equal(result.family, 100);
  assert.equal(result.c, 72);
  assert.equal(result.pc, 100);
  assert.equal(result.eligible, true);
  student.family[0].name = '';
  assert.equal(calculateStudent(student, config).family, null);
});

test('Los registros históricos con participación cumplen el mínimo local y conservan los puntajes superiores', () => {
  const config = settings();
  const student = complete(config);
  student.institutional = Array.from({ length: 5 }, (_, i) => legacy({ id: `anterior-${i}`, status: i < 4 ? 'fulfilled' : 'missed', justification: i < 4 ? '' : 'Incumplimiento documentado' }));
  const before = structuredClone(student.institutional);
  const result = calculateStudent(student, config);
  assert.equal(isAcademicContest(student.institutional[0]), false);
  assert.equal(result.participation, 80);
  assert.equal(result.c, 86);
  assert.equal(result.eligible, true);
  assert.deepEqual(student.institutional, before);
  student.institutional[0].evidence = '';
  assert.equal(calculateStudent(student, config).participation, 80);
  assert.equal(calculateStudent(student, config).eligible, true);
  for (const record of student.institutional.slice(2)) record.status = 'missed';
  assert.equal(calculateStudent(student, config).participation, 60, 'La participación histórica antes valorada en 40 ya no empata con la ausencia.');
});

test('Mezclar registros históricos y concursos nuevos requiere clasificar los históricos expresamente', () => {
  const config = settings();
  const student = complete(config);
  student.institutional.push(legacy());
  const before = structuredClone(student.institutional);
  const result = calculateStudent(student, config);
  assert.equal(result.participation, null);
  assert.equal(result.c, null);
  assert.equal(result.eligible, false);
  assert.ok(result.pending.some(message => message.includes('clasificar expresamente los registros históricos')));
  assert.deepEqual(student.institutional, before);
  student.institutional[1] = contest({ id: 'anterior-1', scope: 'regional' });
  assert.equal(calculateStudent(student, config).participation, 70);
});
