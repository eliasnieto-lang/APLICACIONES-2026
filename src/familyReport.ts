import type { Student, Settings } from '../shared/types';
import type { StudentResult } from '../shared/calculations';
import { fmt } from '../shared/calculations';
import { getBimesterWeights, getEffectiveDimensionWeights, getEffectiveCommitmentWeights } from '../shared/evaluation-policy';
import { CONTEST_SCOPE_OPTIONS, contestParticipationPoints, contestRequiredFields } from '../shared/contests';

// PDF uses built-in WinAnsi fonts. Only ASCII commands go into streams and offsets.
function hexText(value: string) {
  const extra: Record<string, number> = { '–': 150, '—': 151, '“': 147, '”': 148, '’': 146, '…': 133, '•': 149 };
  return Array.from(value.normalize('NFC'), ch => {
    const code = ch.charCodeAt(0);
    return (extra[ch] ?? (code >= 32 && code <= 255 ? code : 32)).toString(16).padStart(2, '0');
  }).join('');
}

function makePdf(pages: string[]) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, i) => (5 + 2*i) + ' 0 R').join(' ') + '] >>',
    ...['Helvetica', 'Helvetica-Bold'].map(font =>
      '<< /Type /Font /Subtype /Type1 /BaseFont /' + font + ' /Encoding /WinAnsiEncoding >>')
  ];
  pages.forEach((stream, i) => {
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + (6 + i*2) + ' 0 R >>');
    objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
  });
  let output = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f \n'];
  objects.forEach((item, i) => {
    offsets.push(String(output.length).padStart(10, '0') + ' 00000 n \n');
    output += (i + 1) + ' 0 obj\n' + item + '\nendobj\n';
  });
  const start = output.length;
  output += 'xref\n0 ' + offsets.length + '\n' + offsets.join('');
  output += 'trailer\n<< /Root 1 0 R /Size ' + offsets.length + ' >>\nstartxref\n' + start + '\n%%EOF\n';
  return new Blob([output], { type: 'application/pdf' });
}

export function familyReport(student: Student, settings: Settings, result: StudentResult) {
  if (student.circleStatus !== 'does_not_remain') throw new Error('La decisión de permanencia no corresponde.');
  const pages: string[] = [];
  const ink = '0.10 0.17 0.24', red = '0.61 0.10 0.18', muted = '0.25 0.32 0.38';
  let y = 0;
  function write(x: number, top: number, value: string, size = 10, bold = false, color = ink) {
    pages[pages.length - 1] += 'BT /F' + (bold ? 2 : 1) + ' ' + size + ' Tf ' + color + ' rg ' +
      x + ' ' + (842 - top) + ' Td <' + hexText(value) + '> Tj ET\n';
  }
  function band(top: number, height: number, color: string) {
    pages[pages.length - 1] += color + ' rg 38 ' + (842-top-height) + ' 519 ' + height + ' re f\n';
  }
  function wrap(value: string, size: number, width: number) {
    const lines: string[] = [];
    let line = '', units = 0;
    for (const ch of value.replace(/\s+/g, ' ').trim()) {
      const advance = /[ilI.,:;! ']/.test(ch) ? .32 : /[MW@%mw]/.test(ch) ? .96 : /[A-ZÁÉÍÓÚÑ]/.test(ch) ? .78 : .61;
      if ((units + advance) * size > width) {
        const cut = line.lastIndexOf(' ') > 0 ? line.lastIndexOf(' ') : line.length;
        lines.push(line.slice(0, cut));
        line = line.slice(cut).trimStart();
        units = line.length * .97;
      }
      line += ch;
      units += advance;
    }
    if (line.trim()) lines.push(line.trim());
    return lines;
  }
  function page() {
    pages.push('');
    band(28, 3, red);
    write(39, 49, 'COLEGIO ALBERT EINSTEIN   /   SUBDIRECCIÓN ACADÉMICA', 9, true, red);
    write(39, 74, 'Evaluación anual de permanencia', 18, true);
    write(39, 92, 'Círculos de Estudio ' + settings.year + '   ·   Año evaluado ' + (settings.year - 1) + '   ·   ' + student.grade + '   ·   Sección ' + student.section, 10, false, muted);
    y = 112;
    for (const line of wrap(student.name, 12, 515)) { write(39, y, line, 12, true); y += 15; }
    band(797, 1, '0.82 0.85 0.87');
    write(39, 813, 'Uso exclusivo de la familia   ·   Colegio Albert Einstein, Huaraz', 9, false, muted);
    write(490, 813, 'Página ' + pages.length, 9, true, muted);
  }
  function space(height: number) { if (y + height > 787) page(); }
  function heading(title: string) {
    space(57);
    band(y, 21, '0.94 0.95 0.97');
    write(45, y + 14, title, 10.5, true, red);
    y += 35;
  }
  function paragraph(value: string, bold = false) {
    const lines = wrap(value, 10, 510);
    if (lines.length < 16) space(lines.length * 13 + 3);
    for (const line of lines) {
      space(13);
      write(41, y, line, 10, bold);
      y += 13;
    }
    y += 3;
  }
  const pct = (weight: number) => String(Math.round(weight * 10000) / 100) + ' %';
  const date = (value: string) => value ? value.split('-').reverse().join('/') : 'Fecha pendiente';
  const weights = getEffectiveDimensionWeights(settings, student);
  const periods = getBimesterWeights(settings);
  const academic = settings.academicWeights, performance = settings.performanceWeights;
  const commitment = getEffectiveCommitmentWeights(settings, result.participation);
  page();
  heading('Resultado para ' + settings.year + '   /   No permanece');
  paragraph('El colegio ha registrado que el estudiante no continuará en el círculo al inicio de ' + settings.year +
    '. Durante el año podrá optar por reincorporarse según su desempeño académico y conductual.');
  if (!result.eligible) paragraph('Informe provisional. Quedan datos o validaciones pendientes de revisión institucional.', true);
  paragraph('Puntaje global sobre 100   ·   ' + fmt(result.total), true);
  paragraph('Cada dimensión aporta su puntaje multiplicado por su peso. La suma se calcula antes de redondear. La decisión de permanencia la registra el colegio por separado.');
  function dimension(label: string, score: number | null, weight: number) {
    space(16);
    write(41, y, label, 10, true);
    write(212, y, fmt(score), 10, true);
    write(302, y, 'Peso ' + pct(weight));
    write(415, y, 'Aporte ' + fmt(score === null ? null : score * weight));
    y += 16;
  }
  dimension('Rendimiento académico', result.a, weights.academic);
  dimension('Desempeño', result.b, weights.performance);
  if (result.commitmentExcluded) paragraph('El promedio se calcula solo con rendimiento académico y desempeño.');
  else dimension('Compromiso', result.c, weights.commitment);
  heading('Rendimiento académico   /   Promedios sobre 100');
  paragraph('Promedio general ' + fmt(result.g) + ' (' + pct(academic.general) + ')   ·   Áreas prioritarias ' + fmt(result.r) +
    ' (' + pct(academic.specialized) + ')   ·   Progresión ' + fmt(result.p) + ' (' + pct(academic.progress) + ').');
  paragraph('La libreta se convierte a puntos (C = 25, B = 50, A = 75 y AD = 100). Pesos por bimestre: I ' +
    pct(periods.first) + ', II ' + pct(periods.second) + ' y III ' + pct(periods.third) + '.');
  const areas = settings.areas.filter(area => Object.hasOwn(result.areaAverages, area.id));
  const areaLines = areas.map(area => {
    const value = result.areaAverages[area.id];
    return area.name + '  ·  ' + fmt(value === null ? null : value * 25);
  });
  if (areaLines.length) paragraph(areaLines.join('     /     '));
  paragraph('El promedio general reúne las áreas cursadas. Las prioritarias agrupan ciencias y letras. La progresión compara el III bimestre con el promedio de I y II, equiparando AD y A solo para medir el cambio.');
  heading('Desempeño   /   Asistencia y convivencia');
  paragraph('Asistencia y puntualidad ' + fmt(result.ap) + ' (' + pct(performance.attendance) + ')   ·   Disciplina ' +
    fmt(result.discipline) + ' (' + pct(performance.discipline) + ').', true);
  const at = student.attendance;
  if (result.attendance !== null && result.punctuality !== null && at.required !== null && at.exempted !== null && at.attended !== null && at.punctual !== null) {
    const expected = at.required - at.exempted;
    paragraph('Días lectivos: ' + at.required + '. Eximidos: ' + at.exempted + '. Asistió ' + at.attended + ' de ' + expected +
      ' días exigibles (' + fmt(result.attendance) + ' %). Inasistencias: ' + (expected-at.attended) + '.');
    paragraph('Llegó a tiempo en ' + at.punctual + ' de ' + at.attended + ' asistencias (' + fmt(result.punctuality) +
      ' %). Tardanzas: ' + (at.attended-at.punctual) + '. Se promedian los dos porcentajes.' + (at.validated ? '' : ' Registro por validar.'));
  } else paragraph('El registro de asistencia está pendiente de revisión.');
  const incidents = student.discipline.incidents;
  if (!incidents.length) paragraph(student.discipline.confirmed ? 'El colegio confirmó que no hay incidencias.' : 'Falta confirmar el registro de incidencias.');
  else {
    paragraph('La disciplina parte de 100 puntos. Las tardanzas se consideran en puntualidad y se evita un segundo descuento.');
    for (const incident of incidents.filter(item => item.verified)) {
      const kind = settings.disciplineTypes.find(item => item.id === incident.typeId);
      const deduction = kind?.punctuality ? 'Incluida en puntualidad' : 'Descuento de disciplina: ' + fmt(kind?.discount ?? null);
      paragraph(date(incident.date) + ' · ' + (kind?.name || 'Incidencia') + '. ' + incident.description +
        (incident.measure ? ' Medida: ' + incident.measure + '.' : '') + ' ' + deduction + '.');
    }
    if (incidents.some(item => !item.verified)) paragraph('Existen registros pendientes de verificación.');
  }
  heading(result.commitmentExcluded ? 'Participaciones y actividades   /   Sin peso en el promedio' : 'Compromiso   /   Participación y familia');
  if (!result.commitmentExcluded) {
    paragraph('Participación institucional ' + fmt(result.participation) + '   ·   Compromiso familiar ' + (result.familyNA ? 'No aplica' : fmt(result.family)), true);
    if (result.familyNA) paragraph(result.c === null ? 'La ponderación está por confirmar.' : 'Se utilizó solo el puntaje de participación institucional.');
    else if (result.participation === 0) paragraph('Con cero puntos de participación, el cumplimiento familiar aporta hasta 40 de los 100 puntos de compromiso.');
    else paragraph('Participación institucional: ' + pct(commitment.participation) + '. Cumplimiento familiar: ' + pct(commitment.family) + '.');
  }
  const status = { pending: 'Pendiente', fulfilled: 'Cumplido', missed: 'Incumplido', justified: 'Justificado', na: 'No aplica' };
  if (!student.institutional.length) paragraph(student.noContestParticipation ? 'Se confirmó que no participó en concursos.' : 'Sin participaciones registradas en la ficha.');
  if (student.institutional.some(item => item.eventType === 'academic_contest') && !result.commitmentExcluded)
    paragraph('Se toma el mayor puntaje por alcance de los concursos. Los puestos se informan como referencia.');
  for (const item of student.institutional) {
    const scope = CONTEST_SCOPE_OPTIONS.find(option => option.value === item.scope);
    const points = contestRequiredFields(item).length ? null : contestParticipationPoints(item);
    const detail = item.eventType === 'academic_contest'
      ? [scope?.label, item.placement, result.commitmentExcluded ? '' : 'Puntos: ' + fmt(points), ['na','missed','justified'].includes(item.status) ? status[item.status] : ''].filter(Boolean).join(' · ')
      : status[item.status];
    paragraph([date(item.date), item.name || 'Actividad institucional', detail, item.validated ? '' : 'Por validar'].filter(Boolean).join(' · '));
  }
  const required = student.family.filter(item => item.required && !['na','justified'].includes(item.status));
  if (student.family.length) {
    paragraph('Actividades familiares cumplidas: ' + required.filter(item => item.status === 'fulfilled').length + ' de ' +
      required.length + ' exigibles. Se excluyen las opcionales, justificadas y no aplicables.');
    for (const item of student.family) paragraph([date(item.date), item.name, status[item.status], item.required ? '' : 'Opcional', item.validated ? '' : 'Por validar'].filter(Boolean).join(' · '));
  }
  return makePdf(pages);
}

export function downloadFamilyReport(student: Student, settings: Settings, result: StudentResult) {
  const url = URL.createObjectURL(familyReport(student, settings, result));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Informe-' + settings.year + '-' + student.name.trim().replace(/[^\p{L}\p{N}]+/gu, '-') + '.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
