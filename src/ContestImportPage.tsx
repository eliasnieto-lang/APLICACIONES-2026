import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { prepareContestDriveArchive } from '../shared/contest-drive-archive';
import type { ContestImportResult, ContestPreview } from '../shared/contest-import';
import type { Dataset } from '../shared/types';

interface Props {
  dataset: Dataset;
  closed: boolean;
  onRefresh: () => Promise<void>;
}

export default function ContestImportPage({ dataset, closed, onRefresh }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const archiveInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ContestPreview | null>(null);
  const [selections, setSelections] = useState(() => new Map<string, string>());
  const [selecting, setSelecting] = useState<string | null>(null);
  const [onlyPending, setOnlyPending] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ContestImportResult | null>(null);

  async function submit<T>(selected: File, data?: { token: string; selections: [string, string][] }): Promise<T> {
    const form = new FormData();
    form.append('file', selected);
    if (data) {
      form.append('token', data.token);
      form.append('selections', JSON.stringify(data.selections));
    }
    const response = await fetch(`/api/contests/import?dataset=${dataset}`, { method: 'POST', body: form });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'No se pudo procesar el Excel de concursos.');
    return body;
  }

  function showReview(review: ContestPreview) {
    setPreview(review);
    setSelections(new Map(review.rows.flatMap(row => row.suggested ? [[row.reference, row.suggested] as const] : [])));
    setSelecting(null);
  }

  async function review(selected: File) {
    setFile(selected);
    setPreview(null);
    setResult(null);
    setError('');
    setPending(true);
    try {
      let workbook = selected;
      if (/\.zip$/i.test(selected.name)) {
        const bytes = await prepareContestDriveArchive(selected);
        workbook = new File([bytes], 'Logros de concursos 2026.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        setFile(workbook);
      }
      showReview(await submit<ContestPreview>(workbook));
    }
    catch (failure) { setError((failure as Error).message); }
    finally { setPending(false); }
  }

  async function apply() {
    if (!file || !preview || !selections.size || closed || pending) return;
    setPending(true);
    setError('');
    try {
      const saved = await submit<ContestImportResult>(file, { token: preview.token, selections: [...selections] });
      setResult(saved);
      setPreview(null);
      await onRefresh();
      showReview(await submit<ContestPreview>(file));
    } catch (failure) { setError((failure as Error).message); }
    finally { setPending(false); }
  }

  const roster = preview?.roster.slice().sort((a, b) => a.name.localeCompare(b.name, 'es') || a.classroom.localeCompare(b.classroom, 'es')) ?? [];
  const byId = new Map(roster.map(student => [student.id, student]));
  const needsReview = (reference: string) => !selections.has(reference);
  const pendingMatches = preview?.rows.filter(row => !row.alreadySaved && needsReview(row.reference)).length ?? 0;
  const selectedMissing = preview?.rows.filter(row => selections.has(row.reference) && row.missing.length).length ?? 0;
  const shown = preview?.rows.filter(row => !onlyPending || (!row.alreadySaved && needsReview(row.reference))) ?? [];

  return <div className="performance-import contest-import">
    <div className="page-heading"><div>
      <h1>Concursos en Excel</h1>
      <p>Relaciona los logros del Excel con las libretas confirmadas y guárdalos en Compromiso.</p>
    </div></div>
    <section className="card performance-import-card">
      <p>Descarga la carpeta de concursos desde Drive. Puedes cargar el ZIP que genera Drive o el Excel consolidado.</p>
      <div className="button-row">
        <button type="button" className="button primary" disabled={closed || pending} onClick={() => archiveInput.current?.click()}><Upload size={17} /> Cargar ZIP de Drive</button>
        <input type="file" accept=".zip" hidden ref={archiveInput} onChange={event => {
          const selected = event.target.files?.[0];
          event.target.value = '';
          if (selected) void review(selected);
        }} />
        <button type="button" className="button secondary" disabled={closed || pending} onClick={() => input.current?.click()}><Upload size={17} /> Cargar Excel de concursos</button>
        <input type="file" accept=".xlsx" hidden ref={input} onChange={event => {
          const selected = event.target.files?.[0];
          event.target.value = '';
          if (selected) void review(selected);
        }} />
      </div>
      {file && <p className="performance-file">{file.name}</p>}
      {pending && <p role="status">Procesando logros…</p>}
      {error && <div className="notice danger" role="alert">{error}
        {file && <button type="button" className="button secondary" disabled={pending || closed} onClick={() => void review(file)}>Revisar de nuevo</button>}
      </div>}
      {result && <p className="notice success" role="status">Logros nuevos {result.added} · Datos completados {result.completed} · Ya registrados {result.unchanged}.</p>}
    </section>

    {preview && <section className="card performance-import-card">
      <h2>Revisar coincidencias</h2>
      <p>Logros seleccionados {selections.size} · Por asignar {pendingMatches}</p>
      {selectedMissing > 0 && <p>{selectedMissing} {selectedMissing === 1 ? 'logro se guardará' : 'logros se guardarán'} por confirmar hasta completar su fecha o alcance.</p>}
      <div className="button-row">
        <button type="button" className="button primary" disabled={closed || pending || !selections.size} onClick={() => void apply()}>Guardar logros seleccionados</button>
        <label className="checkbox-label"><input type="checkbox" checked={onlyPending} onChange={event => setOnlyPending(event.target.checked)} /> Mostrar solo por asignar</label>
      </div>
      {shown.length > 0 && <div className="table-wrap performance-preview contest-preview"><table>
        <thead><tr><th>Alumno en la fuente</th><th>Concurso y logro</th><th>Expediente</th></tr></thead>
        <tbody>{shown.map(row => {
          const selected = byId.get(selections.get(row.reference) ?? (row.alreadySaved ? row.candidates[0] : ''));
          const candidates = row.candidates.map(id => byId.get(id)).filter(student => student !== undefined);
          return <tr key={row.reference}>
            <td><strong>{row.originalName}</strong>{row.sourceClassroom && <small>{row.sourceClassroom}</small>}{row.note && <small>{row.note}</small>}</td>
            <td><strong>{row.contest}</strong><small>{row.result}</small>{row.missing.length > 0 && <small>Por completar {row.missing.join(', ')}</small>}</td>
            <td>{selecting === row.reference ? <select aria-label={`Alumno para ${row.originalName}`} value={selections.get(row.reference) ?? ''} onChange={event => {
              const id = event.target.value;
              setSelections(previous => {
                const next = new Map(previous);
                if (id) next.set(row.reference, id);
                else next.delete(row.reference);
                return next;
              });
              setSelecting(null);
            }}>
              <option value="">Dejar pendiente</option>
              {candidates.length > 0 && <optgroup label="Coincidencias sugeridas">{candidates.map(student => <option key={student.id} value={student.id}>{student.name} · {student.classroom}</option>)}</optgroup>}
              <optgroup label="Alumnos con libreta confirmada">{roster.filter(student => !row.candidates.includes(student.id)).map(student => <option key={student.id} value={student.id}>{student.name} · {student.classroom}</option>)}</optgroup>
            </select> : <>
              {selected && <strong>{selected.name} · {selected.classroom}</strong>}
              <small>{row.reason}</small>
              {!row.identityLocked && <button type="button" className="text-button" disabled={pending || !roster.length} onClick={() => setSelecting(row.reference)}>{selected ? 'Cambiar alumno' : 'Elegir alumno'}</button>}
            </>}</td>
          </tr>;
        })}</tbody>
      </table></div>}
      {!shown.length && <p role="status">Las filas pendientes ya tienen un alumno seleccionado o están registradas.</p>}
    </section>}
  </div>;
}
