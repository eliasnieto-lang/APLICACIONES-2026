import { createDemoState } from './shared/defaults';
import { calculateStudent, fmt } from './shared/calculations';
import { familyReport } from './src/familyReport';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import assert from 'node:assert/strict';
const {settings,students} = createDemoState();
settings.criteriaApproved=true;
const child=students[2];
child.name='Prueba Álvarez Ñíguez';
child.pdfIds=['prueba'];
child.reportApproval={pdfId:'prueba',approvedAt:'2026-10-01T00:00:00.000Z'};
child.academic.forEach(a=>a.validated=true);
child.attendance={required:200,exempted:2,attended:190,punctual:171,validated:true};
child.discipline={confirmed:true,incidents:[{id:'1',date:'2026-07-22',typeId:'grave',description:'Descripción verificada',measure:'Acuerdo formativo',verified:true,evidence:'NO_PUBLICAR'}]};
child.family=[{id:'2',name:'Reunión',required:true,status:'fulfilled',validated:true,date:'2026-05-03',justification:'',evidence:'NO_PUBLICAR'}];
child.institutional=[{...child.family[0],id:'3',name:'Certamen',placement:'2.º lugar',eventType:'academic_contest',scope:'regional'}];
child.validated={academic:true,performance:true,commitment:true};
for(const state of ['remains','pending']){
 child.circleStatus=state;
 assert.throws(()=>familyReport(child,settings,calculateStudent(child,settings)));
}
child.circleStatus='does_not_remain';
async function verify(){
 const result=calculateStudent(child,settings);
 const peers = [0,1,2,3,4].map(i=>{
    const s=structuredClone(child);
    s.id='student'+i;
    s.code='peer'+i;
    s.name='PRIVADO'+i;
    s.academic.forEach(a=>a.grades.forEach(row=>row[2]=i<3?'AD':'B'));
    return s;
  });
  const other=structuredClone(peers[0]);
  other.section='Z'; other.id='OTRA'; other.name='PRIVADO OTRA SECCION';
  peers.push(other);
  const report=familyReport(child,settings,result,[...peers,child]);
 const pdf=await getDocument({data:new Uint8Array(await report.arrayBuffer()),isEvalSupported:false}).promise;
 let all='';
 for(let i=1;i<=pdf.numPages;i++){
  const page=await pdf.getPage(i);
  const text=await page.getTextContent();
  for(const item of text.items){
   if(!('str' in item))continue;
   assert(item.transform[4]+item.width<592 && item.transform[5]>15);
   all+=item.str+' ';
  }
 }
 assert(all.includes(child.name) && !all.includes('NO_PUBLICAR'));
 assert(all.includes(fmt(result.total)));
 console.log('Páginas',pdf.numPages,'Puntaje',result.total);
 return all;
}
const full=await verify();
assert(full.includes('evaluación anual 2026') && full.includes('inicio de 2027'));
assert(full.includes('87.50') || full.includes('87,50'));
assert(!full.includes('PRIVADO'));
assert(full.includes('por debajo'));
assert(full.includes('6 expedientes') && full.includes('3 estudiantes'));
assert(full.includes('III bim.'));
for(const label of ['Inasistencias: 8','Tardanzas: 19','Acuerdo formativo','2.º lugar','Certamen','Reunión'])assert(full.includes(label),label);
child.noContestParticipation=true;
child.institutional=[];
assert((await verify()).includes('40 de los 100'));
child.commitmentEnabled=false;
assert((await verify()).includes('Sin peso en el promedio'));
child.attendance.attended=null;
child.discipline.incidents.push({...child.discipline.incidents[0],description:'NO_PUBLICAR',verified:false});
const incomplete=await verify();
assert(incomplete.includes('provisional') && !incomplete.includes('Tardanzas: 19'));
