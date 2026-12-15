import { downloadFamilyReport } from './familyReport';
import { documentUrl } from './runtime';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, CheckCircle2, ChevronDown, Clock3, FileText, History, Info, LoaderCircle, Plus, Save, ShieldCheck, Trash2, Users } from 'lucide-react';
import type { AreaDefinition, Commitment, Dataset, Grade, PdfRecord, Settings, Student } from '../shared/types';
import { calculateStudent, fmt, getEffectiveDimensionWeights, isCommitmentEnabled } from '../shared/calculations';
import { ACTIVE_BIMESTERS, ALLOWED_COHORTS, isReportApproved, normalizeCohort } from '../shared/policy';
import { ACADEMIC_CONTEST_LABEL, ACADEMIC_CONTEST_TYPE, CONTEST_SCOPE_OPTIONS, NO_CONTEST_PARTICIPATION_POINTS, contestParticipationPoints, contestRequiredFields, isContestScope } from '../shared/contests';
import { PDF_GRADE_PARSER_VERSION, reportWarnings } from '../shared/pdf-parser';
import { activeAreas, hasActiveGrades, isAreaComplete, omittedCompetencyIndexes } from '../shared/academic-policy';
import { commitmentRequiredFields, incidentRequiredFields } from '../shared/record-validation';
import { resolveReportIdentity } from '../shared/filename-identity';
import { getBimesterWeights, getEffectiveCommitmentWeights, NO_CONTEST_COMMITMENT_WEIGHTS } from '../shared/evaluation-policy';

interface Props {
  student: Student;
  students: Student[];
  settings: Settings;
  pdfs: PdfRecord[];
  onSave: (student: Student) => Promise<Student>;
  onBack: () => void;
  onReview?: () => void;
  onRescan?: () => Promise<void>;
  onRequestDelete?: (student: Student) => Promise<void>;
  onSaving?: (operation: Promise<boolean>) => void;
  deleteDisabled?: boolean;
  readOnly: boolean;
  onNext: () => void;
  dataset?: Dataset;
}

const labels = { academic: 'Académico', performance: 'Desempeño', commitment: 'Compromiso', documents: 'Documentos e historial' };
type Tab = keyof typeof labels;
type SaveStatus = 'saved' | 'pending' | 'saving' | 'error';
const uid = () => crypto.randomUUID();
const percent = (n: number) => `${Math.round(n)} %`;
const numberOrNull = (s: string) => s === '' ? null : Number(s);
const emptyRecord = (): Commitment => ({ id: uid(), name: '', date: '', required: false, status: 'pending', justification: '', evidence: '', validated: false });
const documentWarnings = (pdf: PdfRecord, settings: Settings) => [...pdf.warnings.filter(warning => !/^Se reconocieron \d+ de \d+ casillas|^No se reconocieron notas/.test(warning)), ...reportWarnings(pdf, settings, resolveReportIdentity(pdf)).filter(warning => /^Se reconocieron \d+ de \d+ casillas|^No se reconocieron notas/.test(warning))].filter(warning => !/c[oó]digo|a[ñn]o de la libreta no reconocido|revise el per[ií]odo|confirme que corresponde al per[ií]odo/i.test(warning));

function MiniProgress({ label, value, className = '' }: { label: string; value: number; className?: string }) {
  return <div className={`detail-progress ${className}`}><div className="detail-progress-label"><span>{label}</span><strong>{percent(value)}</strong></div><div className="progress-track"><div className="progress-fill" style={{ width: `${value}%` }} /></div></div>;
}

function Metric({ label, value, hint, na }: { label: string; value: number | null; hint?: string; na?: boolean }) {
  return <div className="detail-metric"><span>{label}</span><strong>{na ? 'No aplica' : value === null ? 'Pendiente' : fmt(value)}</strong>{hint && <small>{hint}</small>}</div>;
}

function GradeTable({ definition, grades, omitted = [], weights = getBimesterWeights() }: { definition: AreaDefinition; grades: Grade[][]; omitted?: number[]; weights?: ReturnType<typeof getBimesterWeights> }) {
  const percentages = [weights.first, weights.second, weights.third].map(value => Math.round(value * 10000) / 100);
  return <div className="table-wrap"><table className="academic-table"><thead><tr><th>Competencia</th>{ACTIVE_BIMESTERS.map((b, index) => <th key={b}>{b} bim.<small className="muted block">{percentages[index]} %</small></th>)}</tr></thead><tbody>{definition.competencies.map((competency, row) => <tr key={row}><td>{competency}{omitted.includes(row) && <small className="muted block">No se evalúa en esta aula</small>}</td>{ACTIVE_BIMESTERS.map((b, col) => <td key={b}><span className={`grade-select grade-${grades[row]?.[col] || 'empty'}`} aria-label={`${definition.name}, ${competency}, bimestre ${b}: ${grades[row]?.[col] || (omitted.includes(row) ? 'no se evalúa en esta aula' : 'pendiente de lectura')}`}>{grades[row]?.[col] || '—'}</span></td>)}</tr>)}</tbody></table></div>;
}

export default function StudentDetail({ student, students, settings, pdfs, onSave, onBack, onReview, onRescan, onRequestDelete, onSaving, deleteDisabled = false, readOnly: evaluationReadOnly, onNext, dataset = 'real' }: Props) {
  const [draft, setDraft] = useState<Student>(() => structuredClone(student));
  const [tab, setTab] = useState<Tab>('academic');
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [reportError, setReportError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [rescanning, setRescanning] = useState(false);
  const [rescanError, setRescanError] = useState('');
  const [showProfile, setShowProfile] = useState(false);
  const [preparingDelete, setPreparingDelete] = useState(false);
  const deleteInFlight = useRef(false);
  const readOnly = evaluationReadOnly || preparingDelete;
  const draftRef = useRef(draft);
  const version = useRef(0);
  const savedVersion = useRef(0);
  const academicValidationVersion = useRef(0);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const saveFn = useRef(onSave);
  const saveContext = useRef({ studentId: student.id, dataset });
  const flushRef = useRef<() => Promise<boolean>>(async () => true);
  const mounted = useRef(true);
  const rescanInFlight = useRef(false);
  const rescanAttempts = useRef(new Set<string>());
  // The parent clears the previous dataset in an effect. During that intermediate
  // render, keep its save callback so an unmount cannot write demo data to real.
  if (saveContext.current.studentId === student.id && saveContext.current.dataset === dataset) saveFn.current = onSave;

  const flush = async (): Promise<boolean> => {
    if (timeout.current) clearTimeout(timeout.current);
    if (inFlight.current) return inFlight.current;
    if (version.current === savedVersion.current) return true;
    const operation = (async () => {
      try {
        while (version.current !== savedVersion.current) {
          const savingVersion = version.current;
          const snapshot = structuredClone(draftRef.current);
          if (mounted.current) { setStatus('saving'); setSaveError(''); }
          const saved = await saveFn.current(snapshot);
          if (saved.id === draftRef.current.id) {
            const current = draftRef.current;
            const next = structuredClone(current);
            // Incorporate the revision immediately; the next queued save must use it.
            // A field edited during the request keeps the operator's newer value.
            for (const field of ['code', 'name', 'grade', 'section', 'academic', 'attendance', 'discipline', 'institutional', 'family', 'validated', 'reportApproval', 'commitmentEnabled', 'circleStatus', 'noContestParticipation'] as const) {
              if (JSON.stringify(current[field]) === JSON.stringify(snapshot[field])) {
                Object.assign(next, { [field]: structuredClone(saved[field]) });
              }
            }
            next.updatedAt = saved.updatedAt;
            next.createdAt = saved.createdAt;
            next.history = saved.history;
            next.pdfIds = saved.pdfIds;
            draftRef.current = next;
            if (mounted.current) setDraft(next);
          }
          savedVersion.current = savingVersion;
        }
        if (mounted.current) setStatus('saved');
        return true;
      } catch (error) {
        if (mounted.current) {
          setStatus('error');
          setSaveError(error instanceof Error ? error.message : 'No se pudo guardar la ficha. Tus cambios siguen en pantalla.');
        }
        return false;
      }
    })();
    inFlight.current = operation;
    onSaving?.(operation);
    const ok = await operation;
    inFlight.current = null;
    return ok;
  };
  flushRef.current = flush;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (timeout.current) clearTimeout(timeout.current); void flushRef.current(); };
  }, []);

  useEffect(() => {
    if (student.id === draftRef.current.id) return;
    if (timeout.current) clearTimeout(timeout.current);
    const next = structuredClone(student);
    saveContext.current = { studentId: student.id, dataset };
    saveFn.current = onSave;
    draftRef.current = next;
    version.current = 0;
    savedVersion.current = 0;
    academicValidationVersion.current = 0;
    setDraft(next);
    setStatus('saved');
    setSaveError('');
    setTab('academic');
  }, [student.id]);

  useEffect(() => {
    if (student.id !== draftRef.current.id) return;
    setDraft(current => {
      if (student.updatedAt < current.updatedAt) return current;
      // Grades come only from the scanner. A save response must still retain
      // academic confirmations made while that response was in flight.
      const keepLocalValidation = academicValidationVersion.current > savedVersion.current && student.reportApproval?.pdfId === current.reportApproval?.pdfId;
      const sameGrades = JSON.stringify(student.academic.map(({ areaId, grades }) => ({ areaId, grades }))) === JSON.stringify(current.academic.map(({ areaId, grades }) => ({ areaId, grades })));
      const academic = structuredClone(student.academic).map(area => {
        const local = current.academic.find(item => item.areaId === area.areaId);
        return keepLocalValidation && local && JSON.stringify(local.grades) === JSON.stringify(area.grades) ? { ...area, validated: local.validated } : area;
      });
      const next = { ...current, academic, validated: { ...current.validated, academic: keepLocalValidation && sameGrades ? current.validated.academic : student.validated.academic }, history: student.history, updatedAt: student.updatedAt };
      draftRef.current = next;
      return next;
    });
  }, [student.academic, student.validated.academic, student.history, student.updatedAt]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (version.current === savedVersion.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  const change = (mutate: (next: Student) => void) => {
    if (readOnly || deleteInFlight.current) return;
    const next = structuredClone(draftRef.current);
    mutate(next);
    draftRef.current = next;
    version.current += 1;
    setDraft(next);
    setStatus('pending');
    setSaveError('');
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = setTimeout(() => void flushRef.current(), 700);
  };

  const navigate = async (callback: () => void) => { if (!deleteInFlight.current && await flushRef.current() && mounted.current) callback(); };
  const requestDelete = async () => {
    if (!onRequestDelete || deleteDisabled || deleteInFlight.current || rescanInFlight.current) return;
    deleteInFlight.current = true;
    setPreparingDelete(true);
    try {
      if (await flushRef.current() && mounted.current) await onRequestDelete(structuredClone(draftRef.current));
    } finally {
      deleteInFlight.current = false;
      if (mounted.current) setPreparingDelete(false);
    }
  };
  const confirmChange = async (mutate: (next: Student) => void) => {
    const confirmingVersion = version.current;
    const confirmingStudent = draftRef.current.id;
    if (await flushRef.current() && mounted.current && version.current === confirmingVersion && draftRef.current.id === confirmingStudent) change(mutate);
  };
  const confirmAcademicValidation = async (mutate: (next: Student) => void) => {
    if (rescanInFlight.current) return;
    await confirmChange(next => {
      if (rescanInFlight.current) return;
      mutate(next);
      academicValidationVersion.current = version.current + 1;
    });
  };
  const associatedPdfs = pdfs.filter(pdf => pdf.studentId === draft.id || draft.pdfIds.includes(pdf.id));
  const approvedPdf = associatedPdfs.find(pdf => pdf.id === draft.reportApproval?.pdfId && pdf.studentId === draft.id && pdf.status === 'validated');
  const reportApproved = isReportApproved(draft) && Boolean(approvedPdf);
  const commitmentEnabled = isCommitmentEnabled(draft);
  const dimensionWeights = getEffectiveDimensionWeights(settings, draft);
  const bimesterWeights = getBimesterWeights(settings);
  const bimesterWeightText = `I: ${Math.round(bimesterWeights.first * 10000) / 100} % · II: ${Math.round(bimesterWeights.second * 10000) / 100} % · III: ${Math.round(bimesterWeights.third * 10000) / 100} %`;
  const totalFormula = `${fmt(dimensionWeights.academic * 100)} % A + ${fmt(dimensionWeights.performance * 100)} % B${commitmentEnabled ? ` + ${fmt(dimensionWeights.commitment * 100)} % C` : ''}`;
  const computed = calculateStudent(draft, settings);
  const commitmentWeights = getEffectiveCommitmentWeights(settings, computed.participation);
  const participationProvisional = computed.participation !== null && draft.institutional.some(record =>
    !record.validated || (record.eventType === ACADEMIC_CONTEST_TYPE && contestRequiredFields(record).length > 0));
  const result = reportApproved ? computed : {
    ...computed, a: null, b: null, c: null, total: null, pa: 0, pb: 0, pc: 0, progress: 0,
    eligible: false, status: 'PENDIENTE DE CONFIRMACIÓN',
    pending: [
      'Académico: pendiente de confirmar la libreta PDF.',
      'Desempeño: pendiente de confirmar la libreta PDF antes del registro manual.',
      'Compromiso: pendiente de confirmar la libreta PDF antes del registro manual.',
    ],
  };
  const attendance = draft.attendance;
  const required = attendance.required !== null && attendance.exempted !== null ? attendance.required - attendance.exempted : null;
  const academicAreas = activeAreas(draft, settings);
  const supplementalAreas = (approvedPdf?.supplementalAreas ?? []).filter(hasActiveGrades);
  const supplementalIncomplete = supplementalAreas.some(({ definition, grades }) => !isAreaComplete(definition, { grades }, draft));
  const activeAreasValidated = academicAreas.length > 0 && academicAreas.every(definition => draft.academic.find(area => area.areaId === definition.id)?.validated);
  const academicValidated = draft.validated.academic && activeAreasValidated;
  const activeAreasIncomplete = academicAreas.some(definition => !isAreaComplete(definition, draft.academic.find(area => area.areaId === definition.id), draft));
  const sourceHasGrades = [...(approvedPdf?.areas ?? []), ...(approvedPdf?.supplementalAreas ?? [])].some(hasActiveGrades);
  const cohort = normalizeCohort(draft.grade, draft.section);
  const reviewReport = () => void navigate(onReview ?? onBack);
  const gradeScanKey = approvedPdf ? `${dataset}:${draft.id}:${approvedPdf.id}:${PDF_GRADE_PARSER_VERSION}` : '';

  const rescanGrades = async () => {
    if (!onRescan || readOnly || deleteInFlight.current || rescanInFlight.current || !reportApproved || !approvedPdf) return;
    const scanningStudent = draftRef.current.id;
    const scanningPdf = approvedPdf.id;
    rescanInFlight.current = true;
    rescanAttempts.current.add(gradeScanKey);
    setRescanning(true);
    setRescanError('');
    try {
      if (await flushRef.current() && mounted.current && draftRef.current.id === scanningStudent && draftRef.current.reportApproval?.pdfId === scanningPdf) await onRescan();
    } catch (error) {
      if (mounted.current && draftRef.current.id === scanningStudent) setRescanError(error instanceof Error ? error.message : 'No se pudo volver a leer la libreta PDF.');
    } finally {
      rescanInFlight.current = false;
      if (mounted.current) setRescanning(false);
    }
  };

  useEffect(() => {
    if (!onRescan || readOnly || deleteInFlight.current || !reportApproved || !gradeScanKey || (!activeAreasIncomplete && !supplementalIncomplete && sourceHasGrades) || !settings.areas.some(area => area.eligible && area.competencies.length) || rescanAttempts.current.has(gradeScanKey)) return;
    // Repair an older incomplete reading once. An incomplete result or an error
    // stays visible for review and can be retried explicitly with the button.
    rescanAttempts.current.add(gradeScanKey);
    void rescanGrades();
  }, [gradeScanKey, reportApproved, activeAreasIncomplete, supplementalIncomplete, sourceHasGrades, readOnly, onRescan]);

  const commitmentChange = (kind: 'institutional' | 'family', id: string, patch: Partial<Commitment>, invalidate = true) => change(next => {
    const record = next[kind].find(item => item.id === id)!;
    Object.assign(record, patch);
    if (invalidate) record.validated = false;
    next.validated.commitment = false;
  });

  const renderContests = () => <section className="card detail-records">
    <div className="section-heading">
      <div><span className="eyebrow">PI · ESTUDIANTE</span><h3>CONCURSOS ACADÉMICOS</h3><p className="muted">Completa el tipo de evento, la fecha y la ubicación o puesto. Los demás detalles son opcionales.</p></div>
      <button type="button" className="button secondary" disabled={readOnly} onClick={() => change(next => {
        next.noContestParticipation = false;
        next.institutional.push({ ...emptyRecord(), name: ACADEMIC_CONTEST_LABEL, eventType: ACADEMIC_CONTEST_TYPE, placement: '', required: true, status: 'fulfilled' });
        next.validated.commitment = false;
      })}><Plus size={16} /> Agregar concurso</button>
    </div>
    <p className="muted">La no participación confirmada vale {NO_CONTEST_PARTICIPATION_POINTS} puntos. PI toma el mayor puntaje de los concursos con datos completos. {CONTEST_SCOPE_OPTIONS.map(scope => `${scope.label} ${scope.points}`).join(' · ')}.</p>
    {draft.institutional.length === 0 && (draft.noContestParticipation ? <div className="no-contest-confirmation"><div role="status"><CheckCircle2 size={22} /><div><strong>No participó en concursos · PI {NO_CONTEST_PARTICIPATION_POINTS} puntos</strong><p>Con 100 % de compromiso familiar, esta ficha alcanza {NO_CONTEST_COMMITMENT_WEIGHTS.family * 100} puntos en Compromiso.</p></div></div><button type="button" className="button secondary" disabled={readOnly || rescanning} onClick={() => void confirmChange(next => { next.noContestParticipation = false; next.validated.commitment = false; })}>Deshacer confirmación</button></div> : <div className="empty-state detail-empty no-contest-empty"><Users size={24} /><p>No hay concursos académicos registrados.</p><small>Agrega un concurso o confirma que el estudiante no participó.</small><button type="button" className="button secondary" disabled={readOnly || rescanning} onClick={() => void confirmChange(next => { if (next.institutional.length) return; next.noContestParticipation = true; next.validated.commitment = false; })}>No participó en concursos</button></div>)}
    {draft.institutional.map((record, index) => {
      const selectedScope = record.eventType === ACADEMIC_CONTEST_TYPE ? CONTEST_SCOPE_OPTIONS.find(scope => scope.value === record.scope) : undefined;
      const complete = contestRequiredFields(record).length === 0;
      const points = contestParticipationPoints(record);
      return <div className="commitment-card" key={record.id}>
        <div className="detail-record-header"><strong>{String(index + 1).padStart(2, '0')} · {record.name || 'CONCURSOS ACADÉMICOS'}</strong><span className={`badge ${record.validated ? 'success' : 'warning'}`}>{record.validated ? 'Confirmado' : 'Por confirmar'}</span><button className="icon-button danger" aria-label={`Eliminar ${record.name || 'concurso'}`} disabled={readOnly || Boolean(record.catalogId)} onClick={() => { if (window.confirm(`¿Eliminar el registro “${record.name || 'sin nombre'}”? Se conservará el cambio en el historial.`)) change(next => { next.institutional = next.institutional.filter(item => item.id !== record.id); next.validated.commitment = false; }); }}><Trash2 size={15} /></button></div>
        {record.eventType !== ACADEMIC_CONTEST_TYPE && <p className="muted"><Info size={14} /> Registro anterior conservado. Selecciona un tipo de concurso académico para incorporarlo a la regla actual.</p>}
        <div className="form-grid">
          <label className="field"><span>Tipo de evento · requerido</span><select value={selectedScope?.value ?? ''} disabled={readOnly} onChange={e => commitmentChange('institutional', record.id, { eventType: ACADEMIC_CONTEST_TYPE, scope: isContestScope(e.target.value) ? e.target.value : undefined })}><option value="">Seleccionar tipo de evento</option>{CONTEST_SCOPE_OPTIONS.map(scope => <option key={scope.value} value={scope.value}>Concurso académico {scope.label.toLowerCase()}</option>)}</select></label>
          <label className="field"><span>Fecha · requerida</span><input type="date" value={record.date} disabled={readOnly} onChange={e => commitmentChange('institutional', record.id, { date: e.target.value })} /></label>
          <label className="field"><span>Ubicación / puesto del estudiante · requerido</span><input value={record.placement ?? ''} disabled={readOnly} onChange={e => commitmentChange('institutional', record.id, { placement: e.target.value })} placeholder="Ej.: 1.er puesto" /></label>
        </div>
        {selectedScope && <p className="muted">{points === NO_CONTEST_PARTICIPATION_POINTS ? <>Sin participación en este concurso · {points} puntos.</> : <>Concurso académico {selectedScope.label.toLowerCase()} · {points} puntos{complete ? record.validated ? ' confirmados.' : ' provisionales. Falta confirmar el registro.' : ' posibles al completar los datos requeridos.'}</>}</p>}
        <details><summary>Detalles opcionales</summary>
          <div className="form-grid"><label className="field"><span>Nombre del concurso · opcional</span><input value={record.name} disabled={readOnly || Boolean(record.catalogId)} onChange={e => commitmentChange('institutional', record.id, { name: e.target.value })} /></label><label className="field"><span>Estado · opcional</span><select value={record.status} disabled={readOnly} onChange={e => commitmentChange('institutional', record.id, { status: e.target.value as Commitment['status'] })}><option value="fulfilled">Cumplió</option><option value="pending">Pendiente</option><option value="missed">No cumplió</option><option value="justified">Justificado</option><option value="na">No aplica</option></select></label><label className="field"><span>Justificación / observación · opcional</span><textarea rows={2} value={record.justification} disabled={readOnly} onChange={e => commitmentChange('institutional', record.id, { justification: e.target.value })} /></label><label className="field"><span>Evidencia documental · opcional</span><textarea rows={2} value={record.evidence} disabled={readOnly} onChange={e => commitmentChange('institutional', record.id, { evidence: e.target.value })} /></label></div>
          <label className="checkbox-label"><input type="checkbox" checked={record.representingSchool ?? false} disabled={readOnly} onChange={e => commitmentChange('institutional', record.id, { representingSchool: e.target.checked })} /> Participó representando al colegio · opcional</label>
          {record.catalogId && <p className="muted"><Info size={14} /> Registro conservado de una convocatoria anterior.</p>}
        </details>
        <label className="checkbox-label"><input type="checkbox" checked={record.validated} disabled={readOnly || !complete} onChange={e => { const checked = e.target.checked; void confirmChange(next => { next.institutional.find(item => item.id === record.id)!.validated = checked; next.validated.commitment = false; }); }} /><ShieldCheck size={16} /> He revisado y confirmo este concurso</label>
      </div>;
    })}
  </section>;

  const renderRecords = (kind: 'institutional' | 'family') => {
    if (kind === 'institutional') return renderContests();
    const family = kind === 'family';
    const records = draft[kind];
    const types = family ? settings.familyTypes : settings.activityTypes;
    const addRecord = (missed = false) => change(next => {
      next[kind].push({ ...emptyRecord(), required: true, status: missed ? 'missed' : 'pending' });
      next.validated.commitment = false;
    });
    return <section className="card detail-records">
      <div className="section-heading">
        <div><span className="eyebrow">{family ? 'CF · FAMILIA' : 'PI · ESTUDIANTE'}</span><h3>{family ? 'Compromiso familiar' : 'Participación institucional'}</h3><p className="muted">{family ? 'Registra manualmente reuniones, citaciones y acuerdos formalizados.' : 'Registra manualmente actividades, competencias y compromisos aplicables al estudiante.'}</p></div>
        <div className="button-row"><button type="button" className="button secondary" disabled={readOnly} onClick={() => addRecord()}><Plus size={16} /> Agregar</button><button type="button" className="button secondary" disabled={readOnly} onClick={() => addRecord(true)}>Registrar incumplimiento</button></div>
      </div>
      {records.length === 0 && <div className="empty-state detail-empty"><Users size={24} /><p>No hay {family ? 'compromisos familiares' : 'participaciones institucionales'} registrados.</p><small>Completa la actividad, la fecha y el estado de cada registro. Si no corresponde, selecciona “No aplica”.</small><button className="button ghost" disabled={readOnly} onClick={() => change(next => { next[kind].push({ ...emptyRecord(), status: 'na' }); next.validated.commitment = false; })}>Registrar “No aplica”</button></div>}
      {records.map((record, index) => {
        const complete = commitmentRequiredFields(record).length === 0;
        return <div className="commitment-card" key={record.id}>
          <div className="detail-record-header"><strong>{String(index + 1).padStart(2, '0')} · {record.name || 'Nuevo registro'}</strong><span className={`badge ${record.validated ? 'success' : 'warning'}`}>{record.validated ? 'Validado' : 'Por revisar'}</span><button className="icon-button danger" aria-label={`Eliminar ${record.name || 'registro'}`} disabled={readOnly || Boolean(record.catalogId)} onClick={() => { if (window.confirm(`¿Eliminar el registro “${record.name || 'sin nombre'}”? Se conservará el cambio en el historial.`)) change(next => { next[kind] = next[kind].filter(item => item.id !== record.id); next.validated.commitment = false; }); }}><Trash2 size={15} /></button></div>
          <div className="form-grid"><label className="field"><span>{family ? 'Actividad o compromiso' : 'Actividad, competencia o compromiso'}</span><input list={`${kind}-types`} value={record.name} disabled={readOnly || Boolean(record.catalogId)} onChange={e => commitmentChange(kind, record.id, { name: e.target.value })} /></label><label className="field"><span>Fecha</span><input type="date" value={record.date} disabled={readOnly || Boolean(record.catalogId)} onChange={e => commitmentChange(kind, record.id, { date: e.target.value })} /></label></div>
          {!family && <><label className="field"><span>Ubicación / puesto del estudiante</span><input value={record.placement ?? ''} disabled={readOnly} onChange={e => commitmentChange(kind, record.id, { placement: e.target.value })} /></label><label className="checkbox-label"><input type="checkbox" checked={record.representingSchool ?? false} disabled={readOnly} onChange={e => commitmentChange(kind, record.id, { representingSchool: e.target.checked })} /> Participó representando al colegio</label></>}
          <label className="checkbox-label"><input type="checkbox" checked={record.required} disabled={readOnly || Boolean(record.catalogId)} onChange={e => commitmentChange(kind, record.id, { required: e.target.checked })} /> Exigible para este estudiante</label>
          {record.catalogId && <p className="muted"><Info size={14} /> Registro conservado de una convocatoria anterior.</p>}
          <div className="detail-status-options" role="group" aria-label={`Estado de ${record.name || 'nuevo registro'}`}>{([['fulfilled', 'Cumplió'], ['missed', 'No cumplió'], ['justified', 'Justificada'], ['na', 'No aplica']] as const).map(([value, label]) => <button key={value} type="button" className={`button ${record.status === value ? 'primary' : 'secondary'} ${value}`} aria-pressed={record.status === value} disabled={readOnly} onClick={() => commitmentChange(kind, record.id, { status: value })}>{record.status === value && <Check size={14} />}{label}</button>)}</div>
          {record.status === 'missed' && <p className="muted">Incumplimiento registrado. Puedes añadir una observación o evidencia de forma opcional.</p>}
          <div className="form-grid"><label className="field"><span>Justificación / observación · opcional</span><textarea rows={2} value={record.justification} disabled={readOnly} onChange={e => commitmentChange(kind, record.id, { justification: e.target.value })} /></label><label className="field"><span>Evidencia documental · opcional</span><textarea rows={2} value={record.evidence} disabled={readOnly} onChange={e => commitmentChange(kind, record.id, { evidence: e.target.value })} /></label></div>
          <label className="checkbox-label"><input type="checkbox" checked={record.validated} disabled={readOnly || !complete} onChange={e => { const checked = e.target.checked; void confirmChange(next => { next[kind].find(item => item.id === record.id)!.validated = checked; next.validated.commitment = false; }); }} /><ShieldCheck size={16} /> He revisado y confirmo este registro</label>
        </div>;
      })}
      <datalist id={`${kind}-types`}>{types.map(type => <option key={type} value={type} />)}</datalist>
    </section>;
  };

  return <div className="student-detail">
    <div className="detail-topline"><button className="button ghost" onClick={() => void navigate(onBack)}><ArrowLeft size={17} /> Estudiantes</button><div className={`detail-save-state ${status}`} role="status">{status === 'saving' ? <LoaderCircle size={15} className="spin" /> : status === 'saved' ? <CheckCircle2 size={15} /> : <Clock3 size={15} />}{status === 'saved' ? 'Todos los cambios guardados' : status === 'saving' ? 'Guardando cambios…' : status === 'pending' ? 'Cambios por guardar…' : 'Error al guardar'}{status === 'error' && <button className="button ghost" onClick={() => void flush()}>Reintentar</button>}</div></div>
    <div className="detail-heading"><div className="detail-student-avatar">{draft.name.split(' ').filter(Boolean).slice(0, 2).map(n => n[0]).join('') || 'AE'}</div><div><div className="eyebrow">FICHA DE EVALUACIÓN · {settings.year}</div><h1>{draft.name || 'Nuevo estudiante'}</h1><div className="detail-student-meta"><span>{draft.grade || 'Sin grado'} · Sección {draft.section || '—'}</span><span className={`badge ${result.eligible ? 'success' : 'warning'}`}>{result.status}</span></div></div><button className="button secondary detail-next" onClick={() => void navigate(onNext)}>Siguiente estudiante <ArrowRight size={16} /></button></div>
    {evaluationReadOnly && <div className="alert"><ShieldCheck size={18} /><span>La evaluación está cerrada. Puedes consultar los datos y los documentos; para corregirlos, reabre la evaluación desde Parámetros.</span></div>}
    {saveError && <div className="alert error" role="alert"><Info size={18} /><span>{saveError}</span></div>}
    <button className="button ghost detail-profile-toggle" onClick={() => setShowProfile(value => !value)}>Datos del estudiante <ChevronDown size={16} /></button>
    {showProfile && <section className="card"><div className="form-grid"><label className="field"><span>Apellidos y nombres</span><input value={draft.name} readOnly /></label><label className="field"><span>Aula</span><select value={cohort?.label ?? ''} disabled><option value="">Pendiente de confirmar</option>{ALLOWED_COHORTS.map(item => <option key={item.label} value={item.label}>{item.label}</option>)}</select></label></div><p className="muted">Los apellidos y nombres se reconocen desde el archivo PDF. Puedes corregirlos al revisar la libreta.</p><button className="button ghost" onClick={reviewReport}>Revisar libreta original <ArrowRight size={16} /></button></section>}
    <section className="card evaluation-options"><div><h2>Evaluación y permanencia</h2><p className="muted">Configura las dimensiones que se miden y registra la decisión del círculo.</p></div><div className="form-grid"><label className="checkbox-label"><input type="checkbox" checked={commitmentEnabled} disabled={readOnly || !reportApproved} onChange={e => { const checked = e.target.checked; void confirmChange(next => { next.commitmentEnabled = checked; }); }} /> Incluir Compromiso en el promedio</label><label className="field"><span>Permanencia en el círculo</span><select aria-label="Permanencia en el círculo" value={draft.circleStatus ?? 'pending'} disabled={readOnly} onChange={e => { const value = e.target.value as NonNullable<Student['circleStatus']>; void confirmChange(next => { next.circleStatus = value; }); }}><option value="pending">Pendiente</option><option value="remains">Permanece</option><option value="does_not_remain">No permanece</option></select><small>Decisión manual; el puntaje no la asigna automáticamente.</small></label></div><p className="muted">{totalFormula}. {commitmentEnabled ? 'Se requieren las tres dimensiones.' : 'Solo se requieren Académico y Desempeño; no se exige llenar Compromiso.'}</p>
    {draft.circleStatus === 'does_not_remain' && (
      <div style={{ marginTop: 12 }}>
        <button type="button" className="button primary" disabled={status !== 'saved' || !reportApproved || preparingDelete}
          onClick={() => {
            try {
              downloadFamilyReport(draft, settings, result, students);
              setReportError('');
            } catch {
              setReportError('No se pudo generar el PDF. Revisa los datos de la ficha e inténtalo de nuevo.');
            }
          }}>
          <FileText size={17} /> Descargar informe para la familia (PDF)
        </button>
        {!reportApproved && <p className="muted">Confirma primero la identidad y la libreta del estudiante.</p>}
        {reportApproved && !result.eligible && <p className="muted">El informe se marcará como provisional porque hay datos o validaciones pendientes.</p>}
        {reportError && <p role="alert">{reportError}</p>}
      </div>
    )}
    </section>
    <div className="detail-layout">
      <main className="detail-main">
        {isReportApproved(draft) && !approvedPdf && <div className="alert error" role="alert"><FileText size={18} /><span>No está disponible la libreta PDF aprobada de este estudiante. Revisa los documentos originales y vuelve a vincular o confirmar la libreta para escanear sus notas.</span></div>}
        {!reportApproved && <section className="card detail-intro" role="status"><span className="eyebrow">CONFIRMACIÓN DE LA LIBRETA</span><h2>Libreta pendiente de confirmación</h2><p className="muted">Revisa y confirma la libreta PDF y los datos del estudiante en Importar libretas para habilitar Académico, Desempeño y Compromiso. Los tres ámbitos permanecen pendientes hasta completar este paso.</p><button type="button" className="button primary" onClick={reviewReport}><FileText size={17} /> Revisar y confirmar libreta <ArrowRight size={16} /></button></section>}
        <nav className="tab-list" aria-label="Secciones de la ficha">{(Object.keys(labels) as Tab[]).map(key => <button key={key} type="button" className={`tab ${tab === key ? 'active' : ''}`} disabled={!reportApproved && key !== 'documents'} onClick={() => setTab(key)} aria-current={tab === key ? 'page' : undefined}>{key === 'academic' ? <BookOpen size={16} /> : key === 'performance' ? <ShieldCheck size={16} /> : key === 'commitment' ? <Users size={16} /> : <FileText size={16} />}{labels[key]}</button>)}</nav>
        {reportApproved && tab === 'academic' && <div className="detail-tab-content">
          <section className="card detail-intro"><span className="eyebrow">A · RENDIMIENTO ACADÉMICO</span><h2>La trayectoria detrás del puntaje</h2><p className="muted">Libreta escolar {settings.year - 1}. Las notas de los bimestres I, II y III se leen del PDF y el puntaje se calcula automáticamente. Si falta alguna nota evaluable, vuelve a escanear la libreta. Las casillas pendientes se mantienen vacías hasta reconocerlas con seguridad.</p><div className="detail-grade-legend"><span>AD <b>4</b></span><span>A <b>3</b></span><span>B <b>2</b></span><span>C <b>1</b></span><small>Escala de logro: AD=4, A=3, B=2 y C=1. Promedio ponderado de tres bimestres: {bimesterWeightText}. Se convierte a una escala de 100 puntos; el 4 no representa bimestres.</small></div><button type="button" className="button secondary" disabled={readOnly || rescanning || !onRescan} onClick={() => void rescanGrades()}>{rescanning ? <LoaderCircle size={16} className="spin" /> : <FileText size={16} />}{rescanning ? 'Escaneando notas…' : 'Volver a escanear notas'}</button>{rescanError && <p className="alert error" role="alert">{rescanError}</p>}</section>
          {associatedPdfs.length > 0 && <details className="card detail-original-preview"><summary><FileText size={17} /> Contrastar con la libreta original</summary><p className="muted">Compara las notas reconocidas con el documento original. Para actualizar la lectura, usa “Volver a escanear notas”.</p>{associatedPdfs.filter(pdf => pdf.status !== 'replaced').map(pdf => <div key={pdf.id}><a className="button ghost" href={documentUrl(pdf.id, dataset)} target="_blank" rel="noreferrer">{pdf.name} · Abrir en otra ventana</a><iframe title={`Libreta original: ${pdf.name}`} src={documentUrl(pdf.id, dataset)} style={{ width: '100%', height: 460, border: '1px solid #e9e2dc', borderRadius: 8 }} /></div>)}</details>}
          {academicAreas.length === 0 && supplementalAreas.length === 0 && <section className="card empty-state detail-empty"><BookOpen size={24} /><p>No hay áreas con notas reconocidas</p><small>Puedes volver a escanear la libreta para revisar su lectura.</small></section>}
          {academicAreas.map(definition => {
            const area = draft.academic.find(item => item.areaId === definition.id);
            const complete = isAreaComplete(definition, area, draft);
            const omitted = omittedCompetencyIndexes(definition, area, draft);
            return <section className="card detail-area" key={definition.id}>
              <div className="section-heading"><div><h3>{definition.name}</h3><span className="muted">{definition.competencies.length - omitted.length} competencias{omitted.length ? ' evaluadas' : ''} · Promedio ponderado I–III: <strong>{fmt(result.areaAverages[definition.id] == null ? null : result.areaAverages[definition.id]! * 25)}</strong> / 100</span></div><span className={`badge ${area?.validated ? 'success' : 'warning'}`}>{area?.validated ? 'Área validada' : 'Provisional'}</span></div>
              <GradeTable definition={definition} grades={area?.grades ?? []} omitted={omitted} weights={bimesterWeights} />
              {omitted.length > 0 && <p className="muted detail-area-confirm"><Info size={16} /> Indaga no se evalúa en esta aula; se excluye del promedio. Valida manualmente el área tras revisar las demás notas.</p>}
              <p className="muted detail-area-confirm"><CheckCircle2 size={16} /> {complete ? 'Notas reconocidas desde la libreta PDF.' : 'Lectura incompleta: vuelve a escanear las notas de esta libreta.'}</p>
              <label className="checkbox-label"><input type="checkbox" aria-label={`${definition.name}: área revisada y validada`} checked={area?.validated ?? false} disabled={readOnly || rescanning || !complete} onChange={e => { const checked = e.target.checked; void confirmAcademicValidation(next => { next.academic.find(item => item.areaId === definition.id)!.validated = checked; next.validated.academic = false; }); }} /><ShieldCheck size={16} /> Área revisada y validada</label>
            </section>;
          })}
          {supplementalAreas.length > 0 && <section className="card detail-intro"><h2>Otras notas de la libreta</h2><p className="muted">Estas áreas también se leen del PDF. El puntaje académico se calcula con las áreas elegibles definidas en Parámetros.</p></section>}
          {supplementalAreas.map(({ definition, grades }) => {
            const complete = isAreaComplete(definition, { grades }, draft);
            const omitted = omittedCompetencyIndexes(definition, { grades }, draft);
            return <section className="card detail-area" key={`supplemental-${definition.id}`}><div className="section-heading"><div><h3>{definition.name}</h3><span className="muted">{definition.competencies.length - omitted.length} competencias{omitted.length ? ' evaluadas' : ''} · Notas de la libreta PDF</span></div><span className={`badge ${complete ? 'success' : 'warning'}`}>{complete ? 'Lectura completa' : 'Pendiente de escaneo'}</span></div><GradeTable definition={definition} grades={grades} omitted={omitted} weights={bimesterWeights} /></section>;
          })}
          <section className="card detail-formula"><h3>Fórmula y componentes</h3><div className="detail-metric-grid"><Metric label="General · G" value={result.g} hint={`Peso: ${settings.academicWeights.general * 100} %`} /><Metric label="Ciencias y Letras · R" value={result.r} hint={`Peso: ${settings.academicWeights.specialized * 100} %`} /><Metric label="Progresión · P" value={result.p} hint={`Peso: ${settings.academicWeights.progress * 100} %`} /><Metric label="Ciencias" value={result.science} hint="Índice 1–4 · Matemática + CyT" /><Metric label="Letras" value={result.letters} hint="Índice 1–4 · Comunicación + CCSS + DPCC" /><Metric label="Promedio I–II · S1" value={result.s1} hint={`III · S2: ${fmt(result.s2)} · Índices 1–4`} /></div><p className="formula">Área sobre 100 = 25 × ({bimesterWeights.first.toFixed(2)} × I + {bimesterWeights.second.toFixed(2)} × II + {bimesterWeights.third.toFixed(2)} × III). G = promedio de áreas · R = 25 × [{settings.scienceWeight.toFixed(2)} × Ciencias + {(1 - settings.scienceWeight).toFixed(2)} × Letras]</p><p className="muted">La progresión compara la escala común C–B–A; AD conserva su valor en III sin generar por sí solo una mejora adicional.</p><p className="muted">Comparación de progresión: I–II {fmt(result.progressionS1)} · III {fmt(result.progressionS2)} · Cambio comparable {fmt(result.delta)}.</p><p className="formula">P = 25 × mín(4; máx(1; III real + 0,50 × cambio comparable)). El cambio compara I–II frente a III usando A como techo común.</p></section>
          <section className="card detail-final-validation"><ShieldCheck size={22} /><div><h3>Validación final académica</h3><p className="muted">{result.academicComplete && academicValidated ? 'Todas las áreas con notas reconocidas están completas y validadas.' : result.academicComplete ? 'Revisa y valida cada área con notas reconocidas para confirmar el ámbito académico.' : 'El ámbito académico permanece pendiente hasta completar las notas de las áreas reconocidas.'}</p></div><label className="checkbox-label"><input type="checkbox" checked={draft.validated.academic} disabled={readOnly || rescanning || !reportApproved || !result.academicComplete || !activeAreasValidated} onChange={e => { const checked = e.target.checked; void confirmAcademicValidation(next => { next.validated.academic = checked; }); }} /> Académico revisado y validado</label><span className={`badge ${result.academicComplete && academicValidated ? 'success' : 'warning'}`}>{result.academicComplete && academicValidated ? 'Completo' : 'Pendiente'}</span></section>
        </div>}
        {reportApproved && tab === 'performance' && <div className="detail-tab-content">
          <section className="card"><div className="section-heading"><div><span className="eyebrow">B · DESEMPEÑO ESTUDIANTIL</span><h2>Asistencia y puntualidad</h2><p className="muted">Los días eximidos se restan de los días lectivos. La puntualidad se calcula sobre los días asistidos.</p></div></div><div className="form-grid detail-attendance-grid">{([['required', 'Días lectivos del periodo'], ['exempted', 'Días formalmente eximidos'], ['attended', 'Días asistidos'], ['punctual', 'Ingresos puntuales']] as const).map(([key, label]) => <label className="field" key={key}><span>{label}</span><input type="number" inputMode="numeric" min="0" step="1" value={attendance[key] ?? ''} disabled={readOnly} placeholder="Sin datos" onChange={e => change(next => { next.attendance[key] = numberOrNull(e.target.value); next.attendance.validated = false; next.validated.performance = false; })} /></label>)}</div><div className="detail-derived"><span>Días exigibles <strong>{required ?? 'Pendiente'}</strong></span><span>Tardanzas <strong>{attendance.attended !== null && attendance.punctual !== null ? attendance.attended - attendance.punctual : 'Pendiente'}</strong></span></div><div className="detail-metric-grid"><Metric label="Asistencia" value={result.attendance} hint="100 × asistidos / exigibles" /><Metric label="Puntualidad" value={result.punctuality} hint="100 × puntuales / asistidos" /><Metric label="AP" value={result.ap} hint="(Asistencia + Puntualidad) / 2" /></div><label className="checkbox-label"><input type="checkbox" checked={attendance.validated} disabled={readOnly || result.ap === null} onChange={e => { const checked = e.target.checked; void confirmChange(next => { next.attendance.validated = checked; next.validated.performance = false; }); }} /><ShieldCheck size={16} /> He contrastado y validado la asistencia</label></section>
          <section className="card"><div className="section-heading"><div><h3>Disciplina</h3><p className="muted">Registra solo incidencias verificadas. Una tardanza no genera un segundo descuento disciplinario.</p></div><button className="button secondary" disabled={readOnly || settings.disciplineTypes.filter(t => !t.punctuality).length === 0} onClick={() => change(next => { next.discipline.incidents.push({ id: uid(), typeId: '', date: '', description: '', measure: '', evidence: '', verified: false }); next.discipline.confirmed = false; next.validated.performance = false; })}><Plus size={16} /> Agregar incidencia</button></div>
            {draft.discipline.incidents.length === 0 ? <div className="detail-no-incidents"><CheckCircle2 size={25} /><div><strong>Sin incidencias registradas</strong><p className="muted">Esto cuenta como “sin datos” hasta confirmar la revisión.</p></div><label className="checkbox-label"><input type="checkbox" checked={draft.discipline.confirmed} disabled={readOnly} onChange={e => { const checked = e.target.checked; void confirmChange(next => { next.discipline.confirmed = checked; next.validated.performance = false; }); }} /> Confirmar “Sin incidencias”</label></div> : draft.discipline.incidents.map((incident, index) => {
              const type = settings.disciplineTypes.find(t => t.id === incident.typeId);
              const patch = (values: Partial<typeof incident>) => change(next => { Object.assign(next.discipline.incidents.find(i => i.id === incident.id)!, values); next.discipline.confirmed = false; next.validated.performance = false; });
              return <div className="commitment-card" key={incident.id}><div className="detail-record-header"><strong>Incidencia {index + 1}</strong><span className="badge">{type?.punctuality ? 'Sin descuento duplicado' : type?.discount == null ? 'Descuento sin aprobar' : `Descuento: ${type.discount} puntos`}</span><button className="icon-button danger" disabled={readOnly} aria-label={`Eliminar incidencia ${index + 1}`} onClick={() => { if (window.confirm('¿Eliminar esta incidencia? El cambio se conservará en el historial.')) change(next => { next.discipline.incidents = next.discipline.incidents.filter(i => i.id !== incident.id); next.discipline.confirmed = false; next.validated.performance = false; }); }}><Trash2 size={15} /></button></div><div className="form-grid"><label className="field"><span>Categoría</span><select value={incident.typeId} disabled={readOnly} onChange={e => patch({ typeId: e.target.value, verified: false })}><option value="">Seleccionar categoría</option>{settings.disciplineTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label><label className="field"><span>Fecha</span><input type="date" value={incident.date} disabled={readOnly} onChange={e => patch({ date: e.target.value, verified: false })} /></label><label className="field"><span>Descripción de la incidencia</span><textarea value={incident.description} rows={2} disabled={readOnly} onChange={e => patch({ description: e.target.value, verified: false })} /></label><label className="field"><span>Medida aplicada · opcional</span><textarea value={incident.measure} rows={2} disabled={readOnly} placeholder="Medida según el Reglamento Interno" onChange={e => patch({ measure: e.target.value, verified: false })} /></label><label className="field"><span>Evidencia o referencia documental · opcional</span><textarea value={incident.evidence} rows={2} disabled={readOnly} onChange={e => patch({ evidence: e.target.value, verified: false })} /></label></div><label className="checkbox-label"><input type="checkbox" checked={incident.verified} disabled={readOnly || incidentRequiredFields(incident, settings.disciplineTypes).length > 0} onChange={e => patch({ verified: e.target.checked })} /> Incidencia verificada</label></div>;
            })}
            {draft.discipline.incidents.length > 0 && <label className="checkbox-label"><input type="checkbox" checked={draft.discipline.confirmed} disabled={readOnly || draft.discipline.incidents.some(i => !i.verified)} onChange={e => { const checked = e.target.checked; void confirmChange(next => { next.discipline.confirmed = checked; next.validated.performance = false; }); }} /> Confirmo que el registro disciplinario está completo</label>}
          </section>
          <section className="card detail-formula"><h3>Resultado de desempeño</h3><div className="detail-metric-grid"><Metric label="Asistencia y puntualidad · AP" value={result.ap} hint={`Peso: ${settings.performanceWeights.attendance * 100} %`} /><Metric label="Disciplina · D" value={result.discipline} hint={`Peso: ${settings.performanceWeights.discipline * 100} %`} /><Metric label="Desempeño · B" value={result.b} hint="Puntaje sobre 100" /></div><p className="formula">B = {settings.performanceWeights.attendance.toFixed(2)} × AP + {settings.performanceWeights.discipline.toFixed(2)} × D · D = máx(0; 100 − descuentos verificados)</p></section>
          <section className="card detail-final-validation"><ShieldCheck size={22} /><div><h3>Validación final de desempeño</h3><p className="muted">Requiere asistencia revisada y disciplina confirmada.</p></div><label className="checkbox-label"><input type="checkbox" checked={draft.validated.performance} disabled={readOnly || !result.performanceComplete || !draft.attendance.validated || !draft.discipline.confirmed} onChange={e => { const checked = e.target.checked; void confirmChange(next => { next.validated.performance = checked; }); }} /> Revisado y validado</label></section>
        </div>}
        {reportApproved && tab === 'commitment' && !commitmentEnabled && <section className="card detail-intro"><h2>Compromiso excluido del promedio</h2><p className="muted">Este estudiante se evalúa con Académico y Desempeño. Los registros de Compromiso se conservan y volverán a estar disponibles si habilitas esa dimensión.</p></section>}
        {reportApproved && tab === 'commitment' && commitmentEnabled && <div className="detail-tab-content"><section className="card detail-intro"><span className="eyebrow">C · COMPROMISO INSTITUCIONAL Y FAMILIAR</span><h2>La participación también cuenta</h2><p className="muted">Registra los concursos académicos con su alcance, fecha y ubicación o puesto. Completa los compromisos familiares según sus propias reglas de revisión.</p><div className="detail-metric-grid"><Metric label="Participación institucional · PI" value={result.participation} hint={`Peso ${commitmentWeights.participation * 100} %${participationProvisional ? ' · Puntaje provisional' : ''}`} /><Metric label="Compromiso familiar · CF" value={result.family} na={result.familyNA} hint={`Peso ${commitmentWeights.family * 100} %`} /><Metric label="Compromiso · C" value={result.c} hint="Puntaje sobre 100" /></div></section>{renderRecords('institutional')}{renderRecords('family')}<section className="card detail-formula"><h3>Regla de cálculo</h3><p className="formula">C = {commitmentWeights.participation.toFixed(2)} × PI + {commitmentWeights.family.toFixed(2)} × CF</p><p className="muted">PI = mayor puntaje de un concurso, o {NO_CONTEST_PARTICIPATION_POINTS} si se confirma la no participación. CF = 100 × obligaciones cumplidas / obligaciones exigibles. Confirma los registros para completar el ámbito.</p><p className="muted">Compromiso familiar «No aplica» · <strong>{settings.naPolicy === 'other_component' ? 'Usar el puntaje de participación' : 'Mantener resultado pendiente'}</strong>{settings.naPolicyApproved ? ' · Confirmada institucionalmente' : ' · Pendiente de confirmación institucional'}.</p></section><section className="card detail-final-validation"><ShieldCheck size={22} /><div><h3>Validación final de compromiso</h3><p className="muted">Confirma los concursos académicos y los compromisos familiares registrados.</p></div><label className="checkbox-label"><input type="checkbox" checked={draft.validated.commitment} disabled={readOnly || !result.commitmentComplete || [...draft.institutional, ...draft.family].some(record => !record.validated)} onChange={e => { const checked = e.target.checked; void confirmChange(next => { next.validated.commitment = checked; }); }} /> Revisado y validado</label></section></div>}
        {tab === 'documents' && <div className="detail-tab-content"><section className="card"><div className="section-heading"><div><span className="eyebrow">DOCUMENTOS ORIGINALES</span><h2>Libretas y trazabilidad</h2><p className="muted">Consulta la libreta original y las notas reconocidas durante el escaneo.</p></div></div>{associatedPdfs.length === 0 ? <div className="empty-state"><FileText size={28} /><p>Aún no hay PDF vinculados a este estudiante.</p><small>Vincula una libreta desde Importación masiva.</small></div> : associatedPdfs.map(pdf => <div className="detail-pdf" key={pdf.id}><FileText size={22} /><div><strong>{pdf.name}</strong><small>{new Date(pdf.uploadedAt).toLocaleString('es-PE')} · {pdf.ocr ? 'Lectura OCR' : 'Lectura de texto'} · {pdf.period || 'Libreta PDF'}</small><span className={`badge ${pdf.status === 'validated' ? 'success' : 'warning'}`}>{pdf.status === 'validated' ? 'Lectura confirmada' : pdf.status === 'replaced' ? 'Versión reemplazada' : 'Pendiente de revisión'}</span></div><a className="button secondary" href={documentUrl(pdf.id, dataset)} target="_blank" rel="noreferrer">Ver original <ArrowRight size={15} /></a><details><summary>Ver extracción original y observaciones</summary>{documentWarnings(pdf, settings).length > 0 && <ul>{documentWarnings(pdf, settings).map((warning, i) => <li key={i}>{warning}</li>)}</ul>}<pre className="detail-extracted-text">{pdf.text || 'No se reconoció texto en este documento.'}</pre></details></div>)}</section><section className="card"><div className="section-heading"><div><span className="eyebrow">AUDITORÍA</span><h3>Historial de ajustes</h3><p className="muted">Cada cambio queda registrado con su valor anterior y posterior.</p></div><History size={22} /></div>{draft.history.length === 0 ? <p className="muted">Todavía no hay modificaciones registradas.</p> : <div className="history-list">{[...draft.history].reverse().map(entry => <details className="detail-history-item" key={entry.id}><summary><strong>{entry.field}</strong><time>{new Date(entry.date).toLocaleString('es-PE')}</time></summary><div className="form-grid"><div><span className="eyebrow">ANTES</span><pre>{entry.before || 'Sin valor'}</pre></div><div><span className="eyebrow">DESPUÉS</span><pre>{entry.after || 'Sin valor'}</pre></div></div></details>)}</div>}</section></div>}
        {onRequestDelete && <section className="card danger-zone"><div><h3>Eliminar estudiante</h3><p>Elimina esta ficha, sus evaluaciones y todas sus libretas PDF, incluidas las versiones anteriores y los duplicados asociados.</p></div><button type="button" className="button danger" disabled={deleteDisabled || preparingDelete || rescanning} onClick={() => void requestDelete()}>{preparingDelete ? <LoaderCircle size={17} className="spin" /> : <Trash2 size={17} />}{preparingDelete ? 'Preparando eliminación…' : 'Eliminar estudiante'}</button></section>}
      </main>
      <aside className="detail-sidebar"><section className="card detail-results"><div className="eyebrow">RESULTADOS EN VIVO</div><h3>Una mirada integral</h3><div className="detail-score-row"><span><b className="dimension-letter a">A</b> Académico</span><strong>{fmt(result.a)}</strong></div><div className="detail-score-row"><span><b className="dimension-letter b">B</b> Desempeño</span><strong>{fmt(result.b)}</strong></div><div className="detail-score-row"><span><b className="dimension-letter c">C</b> Compromiso</span><strong>{commitmentEnabled ? fmt(result.c) : 'No incluido'}</strong></div><div className="detail-total"><span>Promedio general</span><strong>{fmt(result.total)}</strong><small>{totalFormula}</small><span className={`badge ${result.eligible ? 'success' : 'warning'}`}>{!reportApproved ? 'Pendiente de confirmación' : result.eligible ? 'Validado para ranking' : 'Resultado provisional'}</span></div><p className="muted detail-score-note">Académico tiene mayor peso. {commitmentEnabled ? 'Se aplican las ponderaciones institucionales.' : 'Los pesos de Académico y Desempeño se redistribuyen sin incluir Compromiso.'}</p></section><section className="card"><span className="eyebrow">AVANCE DEL EXPEDIENTE</span><MiniProgress label="Académico · PA" value={result.pa} className="academic" /><MiniProgress label="Desempeño · PB" value={result.pb} className="performance" />{commitmentEnabled ? <MiniProgress label="Compromiso · PC" value={result.pc} className="commitment" /> : <p className="muted detail-score-note">Compromiso no forma parte de esta evaluación.</p>}<MiniProgress label="Avance total" value={result.progress} className="total" /><p className="muted detail-score-note">Mide completitud del expediente, no rendimiento.</p></section><section className="card detail-pending"><h3>{result.pending.length ? 'Por completar' : 'Revisión completada'}</h3>{result.pending.length ? <ul>{result.pending.map((pending, i) => <li key={i}><Clock3 size={14} /><span>{pending}</span></li>)}</ul> : <p className="muted"><CheckCircle2 size={16} /> Los registros están completos y revisados.</p>}</section><button className="button primary detail-save-button" disabled={readOnly || !reportApproved || status === 'saving' || status === 'saved'} onClick={() => void flush()}><Save size={17} />{status === 'saving' ? 'Guardando…' : 'Guardar ahora'}</button></aside>
    </div>
  </div>;
}
