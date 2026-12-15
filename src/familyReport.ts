import type { Student, Settings } from '../shared/types';
import type { StudentResult } from '../shared/calculations';
import { cohortKey } from '../shared/policy';
import { fmt, rankStudents } from '../shared/calculations';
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


const evaluationYear = 2026;
const entryYear = 2027;
const ink = '0.08 0.16 0.24', red = '0.62 0.09 0.18', slate = '0.26 0.34 0.41';
const teal = '0.03 0.40 0.37', light = '0.94 0.96 0.97', white = '1 1 1';
const pct = (weight: number) => String(Math.round(weight * 10000) / 100) + ' %';
const date = (value: string) => value ? value.split('-').reverse().join('/') : 'Fecha pendiente';
const points = (value: number | null) => value === null ? null : value * 25;
const hundredths = (value: number) => Number(value.toLocaleString('en-US', {useGrouping:false, minimumFractionDigits:2, maximumFractionDigits:2}));

function comparison(student: Student, settings: Settings, result: StudentResult, students: Student[]) {
  if (!result.eligible || result.g === null) return null;
  const group = cohortKey(student.grade, student.section);
  const classmates = students.filter(other => other.id !== student.id && cohortKey(other.grade, other.section) === group);
  const ranking = rankStudents([...classmates, student], settings);
  const leaders = ranking.filter(row => row.position <= 3 && row.result.g !== null);
  if (leaders.length < 3 || ranking.length <= leaders.length) return null;
  const mean = hundredths(leaders.reduce((sum, row) => sum + row.result.g!, 0) / leaders.length);
  return { mean, gap: hundredths(result.g) - mean, count: leaders.length, size: ranking.length,
    included: leaders.some(row => row.student.id === student.id) };
}

function scaleMeaning(value: number) {
  const levels = ['C (inicio)', 'B (en proceso)', 'A (logro esperado)', 'AD (logro destacado)'];
  const score = hundredths(value);
  const index = Math.floor(score / 25) - 1;
  if (score % 25 === 0) return 'coincide con el valor de ' + levels[index];
  return 'se ubica entre ' + levels[index] + ' y ' + levels[index+1];
}

function wrap(text: string, size: number, width: number) {
  const rows: string[] = [];
  let line = '', length = 0;
  for (const char of text.trim().replace(/\s+/g, ' ')) {
    const unit = /[ilI.,:;! ']/.test(char) ? .32 : /[MW@%mw]/.test(char) ? .97 : /[A-ZÁÉÍÓÚÑ]/.test(char) ? .79 : .59;
    if ((length + unit) * size > width) {
      const cut = line.lastIndexOf(' ') > 0 ? line.lastIndexOf(' ') : line.length;
      rows.push(line.slice(0, cut));
      line = line.slice(cut).trimStart();
      length = line.length * .97;
    }
    line += char;
    length += unit;
  }
  if (line.trim()) rows.push(line.trim());
  return rows;
}

export function familyReport(student: Student, settings: Settings, result: StudentResult, students: Student[] = []) {
  if (student.circleStatus !== 'does_not_remain') throw new Error('La decisión de permanencia no corresponde.');
  const pages: string[] = [];
  let y = 0;
  function write(x: number, top: number, value: string, size = 10, bold = false, color = ink) {
    pages[pages.length - 1] += 'BT /F' + (bold ? 2 : 1) + ' ' + size + ' Tf ' + color + ' rg ' +
      x + ' ' + (842 - top) + ' Td <' + hexText(value) + '> Tj ET\n';
  }
  function rect(x: number, top: number, width: number, height: number, color: string) {
    pages[pages.length - 1] += color + ' rg ' + x + ' ' + (842-top-height) + ' ' + width.toFixed(2) + ' ' + height + ' re f\n';
  }
  function page(title: string) {
    pages.push('');
    rect(0,0,595,6,red);
    write(40,35,'COLEGIO ALBERT EINSTEIN',10,true,red);
    write(388,35,'SUBDIRECCIÓN ACADÉMICA',9,true,slate);
    write(40,68,title,21,true);
    y=94;
    for (const line of wrap(student.name,12,510)) {
      write(40,y,line,12,true);
      y+=16;
    }
    write(40,y,student.grade + '   ·   Sección ' + student.section + '   /   Año evaluado ' + evaluationYear + '   /   Permanencia ' + entryYear,10,false,slate);
    y+=22;
    if (!result.eligible) {
      write(40,y,'Informe provisional. Hay datos o validaciones pendientes de revisión.',10,true,red);
      y+=21;
    }
    rect(40,794,515,1,'0.81 0.85 0.87');
    write(40,812,'Círculos de Estudio   /   Informe confidencial para la familia',9,false,slate);
    write(489,812,'Página ' + pages.length,9,true,slate);
  }
  function space(height: number) {
    if (y+height>785) page('Detalle de la evaluación 2026');
  }
  function heading(title: string, minHeight=64) {
    space(minHeight);
    y+=16;
    write(40,y,title,13,true,red);
    y+=21;
  }
  function paragraph(text: string, bold=false, size=10.5) {
    const lines=wrap(text,size,506);
    if (lines.length<17) space(lines.length*14+7);
    for (const line of lines) {
      space(14);
      write(40,y,line,size,bold,bold?ink:slate);
      y+=14;
    }
    y+=7;
  }
  function row(values: string[], positions: number[], style: 'heading'|'body'|'total'='body') {
    const height=style==='heading'?22:24;
    space(height);
    const cells=values.map((v,i)=>wrap(v,style==='heading'?9:10,(positions[i+1]??558)-positions[i]-8));
    const extra=(Math.max(1,...cells.map(lines=>lines.length))-1)*13;
    space(height+extra);
    if (style!=='body') rect(40,y,515,height+extra,style==='heading'?ink:light);
    else rect(40,y+height+extra-1,515,0.6,'0.84 0.87 0.90');
    cells.forEach((lines,i)=>lines.forEach((line,k)=>write(positions[i],y+15+k*13,line,style==='heading'?9:10,style!=='body'||i===values.length-1,style==='heading'?white:ink)));
    y+=height+extra;
  }
  function bar(label:string, score:number, color:string) {
    write(40,y,label,10,true);
    rect(220,y-8,262,8,'0.89 0.92 0.93');
    rect(220,y-8,262*score/100,8,color);
    write(496,y,fmt(score),11,true,color);
    y+=23;
  }
  const weights=getEffectiveDimensionWeights(settings,student);
  const periods=getBimesterWeights(settings);
  const academic=settings.academicWeights;
  const performance=settings.performanceWeights;
  const commitment=getEffectiveCommitmentWeights(settings,result.participation);
  const reference=comparison(student,settings,result,students);
  const areas=settings.areas.filter(area=>Object.hasOwn(result.areaAverages,area.id));
  const completed=areas.filter(area=>result.areaAverages[area.id]!==null)
    .sort((a,b)=>result.areaAverages[b.id]!-result.areaAverages[a.id]!);

  page('Informe de evaluación anual 2026');
  rect(40,y,515,61,'0.985 0.944 0.947');
  rect(40,y,4,61,red);
  write(54,y+19,'DECISIÓN DE PERMANENCIA PARA 2027',9,true,red);
  write(54,y+41,'No continuará en el Círculo de Estudios al inicio de 2027.',14,true);
  y+=81;
  paragraph('El colegio evaluó el desempeño del estudiante durante 2026. A lo largo de 2027, el estudiante podrá reincorporarse al círculo según su rendimiento académico y su conducta.');
  heading('Cómo se obtuvo el puntaje integral');
  const columns=[50,260,362,448];
  row(['Dimensión','Puntaje / 100','Peso','Aporte'],columns,'heading');
  function dimension(label:string,score:number|null,weight:number) {
    row([label,fmt(score),pct(weight),fmt(score===null?null:score*weight)],columns);
  }
  dimension('Rendimiento académico',result.a,weights.academic);
  dimension('Desempeño estudiantil',result.b,weights.performance);
  if (!result.commitmentExcluded) dimension('Compromiso',result.c,weights.commitment);
  row(['Total sobre 100','','',fmt(result.total)],columns,'total');
  y+=17;
  paragraph('Para calcular el total se multiplica cada puntaje por su peso y se suman los aportes antes de redondear.' + (result.commitmentExcluded?' Compromiso quedó fuera del cálculo.':''),false,10);
  heading('Conclusión académica',115);
  if (result.g!==null) {
    paragraph('El promedio de las áreas fue de ' + fmt(result.g) + ' sobre 100. En la escala de la libreta, ese valor ' + scaleMeaning(result.g) + '. El promedio resume las competencias de los tres primeros bimestres.',true);
    if (completed.length>1) {
      const high=completed[0],low=completed[completed.length-1];
      const best=points(result.areaAverages[high.id])!,lowest=points(result.areaAverages[low.id])!;
      if (hundredths(best)>hundredths(lowest)) {
        paragraph('El mayor promedio se obtuvo en ' + high.name + ' (' + fmt(best) + '). Para orientar el trabajo en casa, conviene revisar con el docente las competencias de ' + low.name + ', donde obtuvo ' + fmt(lowest) + ' puntos.');
      } else paragraph('Las áreas evaluadas muestran el mismo promedio. Para orientar el seguimiento, conviene revisar las competencias de cada área en la libreta.');
    }
  } else paragraph('El promedio académico está pendiente. La ficha aún requiere completar o revisar las calificaciones.');
  heading('Comparación con los primeros puestos del aula',162);
  if (reference && result.g!==null) {
    bar('Promedio del estudiante',result.g,teal);
    bar('Media de los primeros puestos',reference.mean,ink);
    const gap=hundredths(reference.gap);
    paragraph(gap===0?'El promedio del estudiante coincide con la media del grupo de referencia.':
      'El promedio del estudiante está ' + fmt(Math.abs(gap)) + ' puntos ' + (gap<0?'por debajo':'por encima') + ' de la media de referencia.',true);
    paragraph('Se revisaron ' + reference.size + ' expedientes validados del mismo grado y sección. Para calcular la referencia se promediaron las calificaciones de los ' + reference.count + ' estudiantes que ocupan los tres primeros puestos por puntaje integral, incluidos los empates.' + (reference.included?' El estudiante integra ese grupo.':'') + ' La comparación es orientativa y no fija un mínimo de permanencia.',false,10);
  } else paragraph(result.eligible?'Se necesitan al menos tres referentes y un grupo más amplio de expedientes validados del mismo grado y sección para presentar la comparación.':'La comparación se calcula cuando se valida la evaluación y hay suficientes expedientes del mismo grado y sección.');

  page('Calificaciones y seguimiento de 2026');
  heading('Rendimiento por área');
  const areaColumns=[50,270,338,406,474];
  row(['Área evaluada','I bim.','II bim.','III bim.','Promedio'],areaColumns,'heading');
  for (const area of areas) {
    const periodsForArea = result.bimestersByArea?.[area.id];
    const bimesters = [0, 1, 2].map(i => fmt(points(periodsForArea?.[i] ?? null)));
    row([area.name,...bimesters,fmt(points(result.areaAverages[area.id]))],areaColumns);
  }
  y+=18;
  paragraph('Valores de la libreta en puntos: C = 25, B = 50, A = 75 y AD = 100. El primer bimestre pesa ' + pct(periods.first) + ', el segundo ' + pct(periods.second) + ' y el tercero ' + pct(periods.third) + '.',false,10);
  const academicColumns=[50,325,444];
  row(['Componente académico','Puntaje / 100','Peso'],academicColumns,'heading');
  row(['Promedio general de áreas',fmt(result.g),pct(academic.general)],academicColumns);
  row(['Áreas prioritarias de ciencias y letras',fmt(result.r),pct(academic.specialized)],academicColumns);
  row(['Progresión del aprendizaje',fmt(result.p),pct(academic.progress)],academicColumns);
  y+=18;
  if (result.s1!==null && result.s2!==null) {
    paragraph('El promedio de los dos primeros bimestres fue ' + fmt(points(result.s1)) + ' y el del tercero fue ' + fmt(points(result.s2)) + '. La progresión ajusta el resultado del tercero con la mitad del cambio observado. Solo para medir ese cambio se equiparan AD y A.',false,10);
  }
  heading('Asistencia y puntualidad',105);
  const at=student.attendance;
  if (result.attendance!==null && result.punctuality!==null && at.required!==null && at.exempted!==null && at.attended!==null && at.punctual!==null) {
    const expected=at.required-at.exempted;
    paragraph('De ' + at.required + ' días lectivos, se eximieron ' + at.exempted + '. Asistió ' + at.attended + ' de ' + expected + ' días exigibles (' + fmt(result.attendance) + ' %). Inasistencias: ' + (expected-at.attended) + '.');
    paragraph('Llegó a tiempo en ' + at.punctual + ' de ' + at.attended + ' asistencias (' + fmt(result.punctuality) + ' %). Tardanzas: ' + (at.attended-at.punctual) + '. El promedio de ambos porcentajes fue ' + fmt(result.ap) + ' y pesa ' + pct(performance.attendance) + ' en desempeño.' + (at.validated?'':' Registro por validar.'));
  } else paragraph('El registro de asistencia está pendiente de revisión.');
  heading('Convivencia y medidas de seguimiento',82);
  const incidents=student.discipline.incidents;
  paragraph('Puntaje de disciplina sobre 100: ' + fmt(result.discipline) + '. Su peso es de ' + pct(performance.discipline) + ' en desempeño. Las tardanzas se cuentan solo en puntualidad.');
  if (!incidents.length) paragraph(student.discipline.confirmed?'El colegio confirmó que no hubo incidencias.':'Falta confirmar el registro de incidencias.');
  for (const incident of incidents.filter(item=>item.verified)) {
    const kind=settings.disciplineTypes.find(item=>item.id===incident.typeId);
    space(65);
    paragraph(date(incident.date) + '   ·   ' + (kind?.name || 'Incidencia') + (kind?.punctuality?'':'   ·   Descuento sobre 100: ' + fmt(kind?.discount??null)),true);
    paragraph(incident.description);
    if (incident.measure) paragraph('Medida adoptada: ' + incident.measure);
  }
  if (incidents.some(item=>!item.verified)) paragraph('Hay incidencias pendientes de verificación.');

  page('Participación y acompañamiento familiar');
  heading('Compromiso institucional y familiar');
  const status = { pending: 'Pendiente', fulfilled: 'Cumplido', missed: 'Incumplido', justified: 'Justificado', na: 'No aplica' };
  if (result.commitmentExcluded) paragraph('Sin peso en el promedio. Estas actividades se presentan para el seguimiento familiar.');
  else {
    const cols=[50,306,445];
    row(['Componente','Puntaje / 100','Peso'],cols,'heading');
    const familyExempt=result.familyNA && result.c!==null;
    row(['Participación institucional',fmt(result.participation),familyExempt?'100 %':result.familyNA?'Pendiente':pct(commitment.participation)],cols);
    row(['Cumplimiento familiar',result.familyNA?'No aplica':fmt(result.family),result.familyNA?'No aplica':pct(commitment.family)],cols);
    row(['Puntaje de compromiso',fmt(result.c),''],cols,'total');
    y+=20;
    if (result.familyNA) paragraph(result.c===null?'La ponderación está por confirmar.':'Solo se utilizó el puntaje de participación institucional.');
    else if (result.participation===0) paragraph('Con cero puntos en participación institucional, el cumplimiento familiar puede aportar hasta 40 de los 100 puntos de compromiso.');
  }
  heading('Concursos y actividades institucionales',88);
  if (!student.institutional.length) paragraph(student.noContestParticipation?'Se confirmó que el estudiante no participó en concursos.':'La ficha no registra participaciones institucionales.');
  if (student.institutional.some(item=>item.eventType==='academic_contest') && !result.commitmentExcluded)
    paragraph('Se toma el mayor puntaje obtenido por alcance del concurso. La participación local vale 60 puntos, la regional 70 y la nacional 100. El puesto se muestra como referencia.');
  for (const item of student.institutional) {
    const scope=CONTEST_SCOPE_OPTIONS.find(option=>option.value===item.scope);
    const score=contestRequiredFields(item).length ? null : contestParticipationPoints(item);
    const detail=item.eventType==='academic_contest'
      ? [scope?.label,item.placement,result.commitmentExcluded?'':'Puntos: '+fmt(score),['na','missed','justified'].includes(item.status)?status[item.status]:'']
      : [status[item.status]];
    space(60);
    paragraph(date(item.date)+'   ·   '+(item.name || 'Actividad institucional'),true);
    paragraph([...detail,item.validated?'':'Por validar'].filter(Boolean).join('   /   '));
  }
  heading('Actividades de la familia',90);
  const required=student.family.filter(item=>item.required && !['na','justified'].includes(item.status));
  if (student.family.length) {
    paragraph('Se cumplieron ' + required.filter(item=>item.status==='fulfilled').length + ' de ' + required.length + ' actividades exigibles. Las opcionales, justificadas y no aplicables se excluyen del cálculo.');
    const cols=[50,141,390];
    row(['Fecha','Actividad','Situación'],cols,'heading');
    for (const item of student.family) {
      if (y>731) { page('Actividades de la familia'); row(['Fecha','Actividad','Situación'],cols,'heading'); }
      row([date(item.date),item.name,[status[item.status],item.required?'':'Opcional',item.validated?'':'Por validar'].filter(Boolean).join(' · ')],cols);
    }
    y+=14;
  } else paragraph('La ficha no registra actividades familiares.');
  heading('Orientación para 2027',98);
  const focus=completed.length>1 && result.areaAverages[completed[0].id]!==result.areaAverages[completed[completed.length-1].id]
    ? 'Revisen junto con el docente una competencia de ' + completed[completed.length-1].name + ' y acuerden cómo comprobar el avance en la próxima evaluación.'
    : 'Revisen la libreta con el tutor y acuerden una meta de aprendizaje que puedan comprobar en la próxima evaluación.';
  paragraph(focus);
  if (result.punctuality!==null && result.punctuality<100) paragraph('Para mejorar la puntualidad, registren durante las próximas cuatro semanas los días de ingreso a tiempo y revisen el resultado con el tutor.');
  return makePdf(pages);
}


export function downloadFamilyReport(student: Student, settings: Settings, result: StudentResult, students: Student[]) {
  const url = URL.createObjectURL(familyReport(student, settings, result, students));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Evaluacion-2026-Permanencia-2027-' + student.name.trim().replace(/[^\p{L}\p{N}]+/gu, '-') + '.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}
