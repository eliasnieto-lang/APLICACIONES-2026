import { useEffect, useState } from 'react';
import type { ConductDetail, ConductStudent } from '../shared/access';
import type { Student } from '../shared/types';
import { ArrowLeft, LogOut, RefreshCw, Save } from 'lucide-react';
import DisciplineEditor from './DisciplineEditor';
import { serverRequest } from './server-api';

export default function ConductPage({ onLogout }: { onLogout: () => Promise<void> }) {
  const [students, setStudents] = useState<ConductStudent[] | null>(null);
  const [student, setStudent] = useState<ConductDetail | null>(null);
  const [draft, setDraft] = useState<Student['discipline'] | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const dirty = Boolean(student && draft !== student.discipline);

  useEffect(() => {
    const controller = new AbortController();
    serverRequest<ConductStudent[]>('/conduct', { signal: controller.signal }).then(setStudents).catch(failure => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  function select(detail: ConductDetail | null) {
    setStudent(detail);
    setDraft(detail?.discipline ?? null);
  }

  async function open(id: string) {
    await run(async () => select(await serverRequest<ConductDetail>(`/conduct/${encodeURIComponent(id)}`)));
  }

  async function save() {
    if (!student || !draft || !dirty || busy) return;
    await run(async () => {
      const saved = await serverRequest<ConductDetail>(`/conduct/${encodeURIComponent(student.id)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedUpdatedAt: student.updatedAt, discipline: draft }),
      });
      select(saved);
      setStudents(current => current?.map(item => item.id === saved.id ? { ...item, confirmed: saved.confirmed } : item) ?? null);
      setMessage('Registro disciplinario guardado.');
    });
  }

  function mayLeave() {
    return !busy && (!dirty || window.confirm('Tienes cambios pendientes. ¿Quieres salir y descartarlos?'));
  }

  const needle = query.trim().toLocaleLowerCase('es');
  const shown = students?.filter(item => `${item.name} ${item.grade} ${item.section}`.toLocaleLowerCase('es').includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name, 'es')) ?? [];

  return <main className="shared-conduct">
    <header className="shared-header">
      <h1>Registro de conducta</h1>
      <button className="button secondary" disabled={busy} onClick={() => { if (mayLeave()) void run(onLogout); }}><LogOut size={17} /> Cerrar sesión</button>
    </header>
    {error && <div className="alert error" role="alert">{error}</div>}
    {student && draft ? <>
      <button className="button ghost shared-back" disabled={busy} onClick={() => { if (mayLeave()) { select(null); setError(''); setMessage(''); } }}><ArrowLeft size={17} /> Estudiantes</button>
      <h2>{student.name}</h2>
      <p>{student.grade} · Sección {student.section}</p>
      {student.closed && <p className="alert" role="status">La evaluación está cerrada.</p>}
      {!student.ready && <p className="alert" role="status">La administración debe confirmar la libreta para habilitar el registro.</p>}
      <div className="detail-tab-content">
        <DisciplineEditor discipline={draft} types={student.types} readOnly={busy || student.closed || !student.ready} onChange={setDraft} onConfirm={confirmed => setDraft({ ...draft, confirmed })} />
      </div>
      <div className="shared-save">
        <button className="button primary" disabled={busy || !dirty || student.closed || !student.ready} onClick={() => void save()}><Save size={17} /> {busy ? 'Guardando…' : 'Guardar conducta'}</button>
        <span role="status">{message || (dirty ? 'Cambios por guardar' : '')}</span>
      </div>
    </> : <section className="card">
      <div className="shared-header">
        <label className="field"><span>Buscar estudiante</span><input value={query} onChange={event => setQuery(event.target.value)} /></label>
        <button className="button secondary" disabled={busy} onClick={() => void run(async () => setStudents(await serverRequest<ConductStudent[]>('/conduct')))}><RefreshCw size={16} /> Actualizar lista</button>
      </div>
      {shown.length > 0 ? <div className="shared-student-list">{shown.map(item => <button key={item.id} className="shared-student" disabled={busy} onClick={() => void open(item.id)}>
        <span><strong>{item.name}</strong><small>{item.grade} · Sección {item.section}</small></span>
        <span className="badge neutral">{!item.ready ? 'Libreta pendiente' : item.confirmed ? 'Disciplina confirmada' : 'Por revisar'}</span>
      </button>)}</div> : <p role="status">{students ? (needle ? 'No se encontraron estudiantes.' : 'Aún no hay estudiantes registrados.') : !error ? 'Cargando estudiantes…' : ''}</p>}
    </section>}
  </main>;
}
