import { CheckCircle2, Plus, Trash2 } from 'lucide-react';
import type { DisciplineType, Incident, Student } from '../shared/types';
import { incidentRequiredFields } from '../shared/record-validation';

interface Props {
  discipline: Student['discipline'];
  types: DisciplineType[];
  readOnly: boolean;
  onChange: (discipline: Student['discipline']) => void;
  onConfirm: (confirmed: boolean) => void;
}

export default function DisciplineEditor({ discipline, types, readOnly, onChange, onConfirm }: Props) {
  const { incidents, confirmed } = discipline;
  const edit = (next: Incident[]) => onChange({ incidents: next, confirmed: false });
  const add = () => edit([...incidents, { id: crypto.randomUUID(), typeId: '', date: '', description: '', measure: '', evidence: '', verified: false }]);

  return <section className="card">
    <div className="section-heading">
      <div><h3>Disciplina</h3><p className="muted">Registra solo incidencias verificadas. Una tardanza no genera un segundo descuento disciplinario.</p></div>
      <button type="button" className="button secondary" disabled={readOnly || !types.some(type => !type.punctuality)} onClick={add}><Plus size={16} /> Agregar incidencia</button>
    </div>
    {incidents.length === 0 ? <div className="detail-no-incidents">
      <CheckCircle2 size={25} />
      <div><strong>Sin incidencias registradas</strong><p className="muted">Esto cuenta como “sin datos” hasta confirmar la revisión.</p></div>
      <label className="checkbox-label"><input type="checkbox" checked={confirmed} disabled={readOnly} onChange={event => onConfirm(event.target.checked)} /> Confirmar “Sin incidencias”</label>
    </div> : incidents.map((incident, index) => {
      const type = types.find(value => value.id === incident.typeId);
      const patch = (values: Partial<Incident>) => edit(incidents.map(value => value.id === incident.id ? { ...value, ...values } : value));
      const remove = () => {
        if (window.confirm('¿Eliminar esta incidencia? El cambio se conservará en el historial.')) edit(incidents.filter(value => value.id !== incident.id));
      };

      return <div className="commitment-card" key={incident.id}>
        <div className="detail-record-header">
          <strong>Incidencia {index + 1}</strong>
          <span className="badge">{type?.punctuality ? 'Sin descuento duplicado' : type?.discount == null ? 'Descuento sin aprobar' : `Descuento: ${type.discount} puntos`}</span>
          <button type="button" className="icon-button danger" disabled={readOnly} aria-label={`Eliminar incidencia ${index + 1}`} onClick={remove}><Trash2 size={15} /></button>
        </div>
        <div className="form-grid">
          <label className="field"><span>Categoría</span><select value={incident.typeId} disabled={readOnly} onChange={event => patch({ typeId: event.target.value, verified: false })}><option value="">Seleccionar categoría</option>{types.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}</select></label>
          <label className="field"><span>Fecha</span><input type="date" value={incident.date} disabled={readOnly} onChange={event => patch({ date: event.target.value, verified: false })} /></label>
          <label className="field"><span>Descripción de la incidencia</span><textarea value={incident.description} maxLength={2000} rows={2} disabled={readOnly} onChange={event => patch({ description: event.target.value, verified: false })} /></label>
          <label className="field"><span>Medida aplicada · opcional</span><textarea value={incident.measure} maxLength={2000} rows={2} disabled={readOnly} placeholder="Medida según el Reglamento Interno" onChange={event => patch({ measure: event.target.value, verified: false })} /></label>
          <label className="field"><span>Evidencia o referencia documental · opcional</span><textarea value={incident.evidence} maxLength={2000} rows={2} disabled={readOnly} onChange={event => patch({ evidence: event.target.value, verified: false })} /></label>
        </div>
        <label className="checkbox-label"><input type="checkbox" checked={incident.verified} disabled={readOnly || incidentRequiredFields(incident, types).length > 0} onChange={event => patch({ verified: event.target.checked })} /> Incidencia verificada</label>
      </div>;
    })}
    {incidents.length > 0 && <label className="checkbox-label"><input type="checkbox" checked={confirmed} disabled={readOnly || incidents.some(incident => !incident.verified)} onChange={event => onConfirm(event.target.checked)} /> Confirmo que el registro disciplinario está completo</label>}
  </section>;
}
