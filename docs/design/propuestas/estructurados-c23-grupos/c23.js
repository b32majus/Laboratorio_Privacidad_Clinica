/* C2.3 interactive DESIGN MOCK only. No upload, V4 write, network or storage.
   All decisions are ephemeral and synthetic: DO NOT copy as an implementation. */
(function(){
"use strict";
const $ = id => document.getElementById(id);
const rows = window.C23_SIM_ROWS;
if (!Array.isArray(rows) || rows.length !== 400) throw new Error("C2.3 requires the C2.2 400-column synthetic fixture");
const specs = {
 NAD: {title:"Familia NAD_*",intro:"Cabeceras que empiezan por NAD_. La coincidencia de nombre no explica qué variable clínica contiene cada campo ni autoriza conservarla."},
 NAT: {title:"Familia NAT_*",intro:"Cabeceras que empiezan por NAT_. Algunas columnas parecen similares, pero hay que excluir explícitamente fechas, identificadores y texto libre."},
 OTHER: {title:"Otras columnas",intro:"Cabeceras heterogéneas que no se pueden clasificar conjuntamente solo porque todavía estén pendientes."}
};
const classes = {sensitive:"Sensible",insensitive:"No sensible",quasi:"Cuasi-identificador"};
const exceptions = /(fecha|nacim|date|id_?|paciente|dni|nombre|direccion|direcci[oó]n|texto|observ|coment|nota|libre|extra.n|raro)/i;
const allFamilies = {
 NAD: rows.filter(c=>c.name.startsWith("NAD_")),
 NAT: rows.filter(c=>c.name.startsWith("NAT_")),
 OTHER: rows.filter(c=>!c.name.startsWith("NAD_")&&!c.name.startsWith("NAT_"))
};
function reason(c){
 const s=c.name.toLowerCase();
 if(/fecha|nacim|date/.test(s))return "Señal de fecha: requiere política específica";
 if(/id_|paciente|dni|nombre|direcci[oó]n|direccion/.test(s))return "Posible identificador directo: excluir de clasificación conjunta";
 if(/texto|observ|coment|nota|libre/.test(s))return "Posible texto libre: requiere revisión de contenido";
 if(/extra.n|raro/.test(s))return "Valor o estructura atípica: revisar por separado";
 return c.category==="identifier"?"Identificador":c.category==="attention"?"Señal de riesgo":"No agrupable";
}
function groupEligible(name){
 return (allFamilies[name]||[]).filter(c=>c.category==="other"&&!exceptions.test(c.name));
}
function groupExcluded(name){
 return (allFamilies[name]||[]).filter(c=>!groupEligibleCache[name].includes(c));
}
const groupEligibleCache = {NAD:groupEligible("NAD"),NAT:groupEligible("NAT"),OTHER:[]};
const excludedCache = {NAD:groupExcluded("NAD"),NAT:groupExcluded("NAT"),OTHER:allFamilies.OTHER};
const decisions = new Map();
const selections = {NAD:new Set(),NAT:new Set()};
const previous = {NAD:null,NAT:null};
let active="NAD",page=0,sampleId=null;
const memberPageSize=12;
function changeGroup(key){
 active=key;page=0;sampleId=null;$("c23-class").value="";$("c23-confirm").checked=false;
 $("c23-feedback").className="c23-feedback";$("c23-feedback").textContent="Ninguna clasificación aplicada en esta vista.";
 render();
}
function renderStats(){
 $("c23-pending").textContent=String(rows.filter(c=>c.category!=="identifier").length-decisions.size);
 $("c23-decided").textContent=String(decisions.size);
 $("c23-candidates").textContent=String([...groupEligibleCache.NAD,...groupEligibleCache.NAT].filter(c=>!decisions.has(c.id)).length);
 for(const btn of document.querySelectorAll("[data-c23-group]")){
  const key=btn.dataset.c23Group;
  const group=allFamilies[key];
  const decided=group.filter(c=>decisions.has(c.id)).length;
  btn.setAttribute("aria-pressed",String(active===key));
  const count=btn.querySelector(".c23-count");
  count.textContent=key==="OTHER"?group.length+" columnas sin familia":decided+"/"+group.length+" clasificadas";
  count.classList.toggle("done",decided>0 && decided===groupEligibleCache[key]?.length);
 }
}
function renderMembers(){
 const eligible=groupEligibleCache[active]||[];
 const sel=selections[active]||new Set();
 const maxPage=Math.max(1,Math.ceil(eligible.length/memberPageSize));
 page=Math.min(page,maxPage-1);
 const start=page*memberPageSize; const members=eligible.slice(start,start+memberPageSize);
 const tbody=$("c23-members");tbody.replaceChildren();
 for(const c of members){
  const tr=document.createElement("tr"),td1=document.createElement("td"),td2=document.createElement("td"),td3=document.createElement("td");
  const check=document.createElement("input");check.type="checkbox";check.checked=sel.has(c.id);
  check.setAttribute("aria-label","Incluir "+c.name+" en clasificación de grupo");
  check.onchange=()=>{if(check.checked)sel.add(c.id);else sel.delete(c.id);clearAck();updateDecisionPreview()};
  td1.append(check);
  const b=document.createElement("button");b.className="c23-name";b.type="button";
  b.textContent=c.name;b.setAttribute("aria-label","Mostrar muestra ficticia de "+c.name);
  b.onclick=()=>{sampleId=c.id;renderSample()};
  td2.append(b);
  td3.className="c23-quiet";td3.textContent=decisions.has(c.id)?"Clasificada en maqueta: "+classes[decisions.get(c.id)]:"Pendiente";
  tr.append(td1,td2,td3);tbody.append(tr);
 }
 $("c23-range").textContent=eligible.length?"Columnas "+(start+1)+"–"+Math.min(start+memberPageSize,eligible.length)+" de "+eligible.length+" candidatas":"Sin candidatas";
 $("c23-page").textContent=(page+1)+"/"+maxPage;
 $("c23-prev").disabled=page===0;$("c23-next").disabled=page+1>=maxPage;
 renderSample();
}
function renderSample(){
 const elem=$("c23-sample");
 if(sampleId===null){elem.hidden=true;elem.style.display="none";return}
 const c=rows.find(r=>r.id===sampleId);
 if(!c){sampleId=null;elem.hidden=true;elem.style.display="none";return}
 elem.hidden=false;elem.style.display="grid";
 $("c23-sample-title").textContent="Muestra ficticia · "+c.name;
 $("c23-sample-value").textContent="Filas inventadas 1–3: valor sintético A · valor sintético B · valor sintético C";
}
function renderExceptions(){
 const list=$("c23-exception-list");list.replaceChildren();
 const excluded=excludedCache[active]||[];
 $("c23-exception-summary").textContent=active==="OTHER"?"Sin familia común · "+excluded.length+" columnas":excluded.length+" columnas apartadas: ver motivos";
 for(const c of excluded.slice(0,18)){
  const li=document.createElement("li"),strong=document.createElement("strong");
  strong.textContent=c.name;li.append(strong,document.createTextNode(" · "+reason(c)));list.append(li);
 }
 if(excluded.length>18){
  const li=document.createElement("li");li.textContent="…y otras "+(excluded.length-18)+" columnas, fuera de aprobación grupal.";list.append(li);
 }
}
function effectText(){
 const n=selections[active]?.size||0,k=$("c23-class").value;
 if(!n)return "Selecciona expresamente las columnas que deseas clasificar. Las demás seguirán pendientes.";
 if(!k)return n+" columnas seleccionadas. Elige la clasificación; todavía no se ha asignado ninguna acción.";
 if(k==="sensitive")return n+" columnas → Clasificación «Sensible» → V4 propone CONSERVAR el atributo clínico. Se mantendría su valor original: esto NO prueba anonimización ni resuelve riesgo agregado.";
 if(k==="insensitive")return n+" columnas → Clasificación «No sensible» → V4 propone CONSERVAR. Solo es válido si has comprobado que no contiene datos personales. El conjunto completo sigue sujeto a evaluación.";
 return n+" columnas → Clasificación «Cuasi-identificador» → V4 mantiene REQUIERE REVISIÓN o un tratamiento específico permitido. No basta clasificarlas para desbloquear exportación.";
}
function clearAck(){$("c23-confirm").checked=false}
function updateDecisionPreview(){
 const n=selections[active]?.size||0;
 $("c23-selected-count").textContent=n+" columnas seleccionadas";
 $("c23-effect").textContent=effectText();
 $("c23-apply").textContent=n?"Confirmar "+n+" columnas":"Confirmar clasificación";
 $("c23-apply").disabled=active==="OTHER"||n===0||!$("c23-class").value||!$("c23-confirm").checked;
 $("c23-undo").disabled=active==="OTHER"||previous[active]===null;
}
function render(){
 renderStats();
 const spec=specs[active];$("c23-family-title").textContent=spec.title+" · revisión conjunta";
 $("c23-family-intro").textContent=spec.intro;
 $("c23-total").textContent=allFamilies[active].length+" columnas en este grupo";
 $("c23-eligible").textContent=(groupEligibleCache[active]||[]).length+" candidatas";
 $("c23-excluded").textContent=(excludedCache[active]||[]).length+" excepciones apartadas";
 $("c23-group-work").hidden=active==="OTHER";$("c23-other-message").hidden=active!=="OTHER";
 $("c23-group-work").style.display=active==="OTHER"?"none":"block";
 $("c23-other-message").style.display=active==="OTHER"?"block":"none";
 if(active!=="OTHER"){renderMembers();renderExceptions()}
 updateDecisionPreview();
}
document.querySelectorAll("[data-c23-group]").forEach(b=>b.onclick=()=>changeGroup(b.dataset.c23Group));
$("c23-select-all").onclick=()=>{const set=selections[active];if(!set)return;for(const c of groupEligibleCache[active])set.add(c.id);clearAck();renderMembers();updateDecisionPreview()};
$("c23-clear").onclick=()=>{selections[active]?.clear();clearAck();renderMembers();updateDecisionPreview()};
$("c23-prev").onclick=()=>{if(page>0)page--;sampleId=null;renderMembers()};
$("c23-next").onclick=()=>{if((page+1)*memberPageSize<groupEligibleCache[active].length)page++;sampleId=null;renderMembers()};
$("c23-class").onchange=()=>{clearAck();updateDecisionPreview()};
$("c23-confirm").onchange=updateDecisionPreview;
$("c23-hide-sample").onclick=()=>{sampleId=null;renderSample()};
$("c23-apply").onclick=()=>{
 const set=selections[active],value=$("c23-class").value;
 if(!set || !set.size || !value || !$("c23-confirm").checked)return;
 // A single simulated all-or-nothing mutation. This is NOT the V4 authority.
 const allowed=new Set(groupEligibleCache[active].map(c=>c.id));
 if([...set].some(id=>!allowed.has(id))){
  $("c23-feedback").className="c23-feedback";$("c23-feedback").textContent="No se aplicó nada: el grupo contiene una columna incompatible.";return;
 }
 const before=new Map([...set].map(id=>[id,decisions.has(id)?decisions.get(id):null]));
 const actionIds=[...set];
 for(const id of actionIds)decisions.set(id,value);
 previous[active]={before,ids:actionIds};
 set.clear();$("c23-class").value="";clearAck();sampleId=null;
 $("c23-feedback").className="c23-feedback good";
 $("c23-feedback").textContent=actionIds.length+" columnas clasificadas expresamente como «"+classes[value]+"» en esta maqueta. Las demás siguen pendientes; V4 real NO se ha modificado.";
 renderStats();renderMembers();updateDecisionPreview();
};
$("c23-undo").onclick=()=>{
 const item=previous[active];if(!item)return;
 for(const [id,value] of item.before){if(value===null)decisions.delete(id);else decisions.set(id,value)}
 const n=item.ids.length;previous[active]=null;sampleId=null;clearAck();
 $("c23-feedback").className="c23-feedback";$("c23-feedback").textContent="Deshecha la última clasificación del grupo ("+n+" columnas); no se han modificado otras familias.";
 renderStats();renderMembers();updateDecisionPreview();
};
render();
})();
