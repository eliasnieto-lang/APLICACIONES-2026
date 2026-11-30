import { useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import type { PerformanceImportPreview } from '../shared/performance-import';
import type { Dataset } from '../shared/types';

interface Props {
  dataset: Dataset;
  closed: boolean;
  downloading: boolean;
  onDownload: () => Promise<void>;
  onRefresh: () => Promise<void>;
}

export default function PerformanceImportPage({ dataset, closed, downloading, onDownload, onRefresh }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PerformanceImportPreview | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<number | null>(null);

  async function submit<T>(selected: File, token?: string): Promise<T> {
    const form = new FormData();
    form.append('file', selected);
    if (token) form.append('token', token);
    const response = await fetch(`/api/performance/import?dataset=${dataset}`, { method: 'POST', body: form });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'No se pudo procesar el Excel.');
    return body;
  }

  async function review(selected: File) {
    setFile(selected);
    setPreview(null);
    setResult(null);
    setError('');
    setPending(true);
    try { setPreview(await submit<PerformanceImportPreview>(selected)); }
    catch (failure) { setError((failure as Error).message); }
    finally { setPending(false); }
  }

  async function apply() {
    if (!file || !preview?.students.length || preview.errors.length || closed || pending) return;
    setPending(true);
    setError('');
    try {
      const { updated } = await submit<{ updated: number }>(file, preview.token);
      setPreview(null);
      setFile(null);
      setResult(updated);
      await onRefresh();
    } catch (failure) {
      setPreview(null);
      setError((failure as Error).message);
    } finally { setPending(false); }
  }

  return <div className="performance-import">
    <div className="page-heading"><div>
      <h1>Desempeño en Excel</h1>
      <p>Registra asistencia, puntualidad y disciplina en las fichas de tus estudiantes.</p>
    </div></div>
    <section className="card performance-import-card">
      <h2>Plantilla y carga</h2>
      <p>Descarga los nombres y aulas de los alumnos con libreta confirmada en las dos pestañas.</p>
      <p>Tu colaborador completa los conteos en <strong>ASISTENCIA Y PUNTUALIDAD</strong>. En <strong>DISCIPLINA</strong> selecciona <strong>Sin incidencias</strong> o registra el caso en la fila del alumno.</p>
      <div className="button-row">
        <button type="button" className="button secondary" disabled={pending || downloading} onClick={() => void onDownload()}><Download size={17} /> Descargar plantilla con alumnos</button>
        <button type="button" className="button primary" disabled={closed || pending || downloading} onClick={() => input.current?.click()}><Upload size={17} /> Cargar Excel</button>
        <input type="file" accept=".xlsx" hidden ref={input} onChange={event => {
          const selected = event.target.files?.[0];
          event.target.value = '';
          if (selected) void review(selected);
        }} />
      </div>
      {file && <p className="performance-file"><FileSpreadsheet size={17} /> {file.name}</p>}
      {pending && <p role="status">Procesando archivo…</p>}
      {result !== null && <p className="notice success" role="status">Se actualizó el desempeño de {result} {result === 1 ? 'estudiante' : 'estudiantes'}. Revisa las fichas para la validación final.</p>}
      {error && <div className="notice danger" role="alert">
        {error}
        {file && <button type="button" className="button secondary" disabled={pending || closed} onClick={() => void review(file)}>Revisar de nuevo</button>}
      </div>}
    </section>
    {preview && <section className="card performance-import-card">
      <h2>Revisión antes de guardar</h2>
      {preview.errors.length ? <>
        <p role="alert">Corrige las filas indicadas y vuelve a cargar el archivo.</p>
        <ul className="performance-errors">{preview.errors.map((issue, index) => <li key={index}>{issue}</li>)}</ul>
      </> : preview.students.length ? <>
        <p>{preview.students.length} {preview.students.length === 1 ? 'ficha se actualizará' : 'fichas se actualizarán'}. Las celdas vacías conservan los datos de la ficha.</p>
        <div className="table-wrap performance-preview"><table>
          <thead><tr><th>Estudiante</th><th>Aula</th><th>Cambios</th></tr></thead>
          <tbody>{preview.students.map((student, index) => <tr key={index}>
            <td>{student.name}</td><td>{student.classroom}</td>
            <td>{[student.attendance && 'Asistencia y puntualidad', student.discipline && 'Disciplina', student.newIncidents > 0 && `${student.newIncidents} ${student.newIncidents === 1 ? 'incidencia nueva' : 'incidencias nuevas'}`].filter(Boolean).join(' · ')}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="button-row"><button type="button" className="button primary" disabled={closed || pending} onClick={() => void apply()}>Aplicar cambios</button></div>
      </> : <p role="status">{preview.unchanged ? 'Las filas completadas ya coinciden con los expedientes.' : 'Completa la asistencia o disciplina de al menos un alumno en el Excel.'}</p>}
    </section>}
  </div>;
}
