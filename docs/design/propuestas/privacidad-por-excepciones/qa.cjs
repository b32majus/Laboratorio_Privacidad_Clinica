const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'/srv/kairos-lab/proyectos/laboratorio-privacidad/worktrees/v3-react-vertical-20261123/node_modules/playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const base=process.env.PREVIEW_URL||'http://127.0.0.1:43551/propuesta-excepciones/index.html';
(async()=>{
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const results=[];
try{
for(const width of [1440,375,320]){
 const page=await browser.newPage({viewport:{width,height:900}});
 const errors=[],outside=[],downloads=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith(new URL(base).origin+'/'))outside.push(r.url())});page.on('download',d=>downloads.push(d.suggestedFilename()));
 await page.goto(base);await page.locator('#signals .signal-row').first().waitFor();
 assert.equal(await page.locator('#signals .signal-row').count(),13);
 assert.equal(await page.locator('#n-signals').textContent(),'15');assert.equal(await page.locator('#n-remaining').textContent(),'482');
 assert.equal(await page.locator('#review-next').isDisabled(),true);
 assert.equal(await page.locator('#study-prefix').isDisabled(),true);
 assert.equal(await page.getByLabel('Tratamiento DNI',{exact:true}).isDisabled(),true);
 assert.equal(await page.getByLabel('Tratamiento Edad',{exact:true}).inputValue(),'Conservar original');
 await page.locator('#patient-source').selectOption('ID_Paciente');
 await page.locator('#study-prefix').fill('DEMO');
 await page.locator('#visits').check();
 assert.match(await page.locator('#id-rows').innerText(),/DEMO_001 · Visita 2/);
 await page.locator('#other-id').selectOption('Seudonimizar');assert.match(await page.locator('#preview').innerText(),/NHC\s+DEMO_001/);
 await page.getByLabel('Tratamiento Edad',{exact:true}).selectOption('Rango');
 await page.getByLabel('Tamaño del intervalo de edad').selectOption('5');
 assert.match(await page.locator('#preview').innerText(),/45–49 años/);
 await page.getByLabel('Tratamiento Medico',{exact:true}).selectOption('Eliminar');
 await page.locator('#search').fill('Campo_contacto_adicional');
 await page.getByRole('button',{name:'Añadir Campo_contacto_adicional',exact:true}).click();
 assert.equal(await page.locator('#n-signals').textContent(),'16');assert.equal(await page.locator('#n-remaining').textContent(),'481');
 await page.getByLabel('Tratamiento Campo_contacto_adicional',{exact:true}).selectOption('Eliminar');
 await page.locator('#ack').check();assert.equal(await page.locator('#review-next').isEnabled(),true);
 await page.locator('#review-next').click();assert.equal(await page.locator('#gate').isVisible(),true);
 assert.match(await page.locator('#gate').textContent(),/Resultado bloqueado/);
 await page.locator('#added').getByRole('button',{name:'Deshacer'}).click();assert.equal(await page.locator('#n-remaining').textContent(),'482');assert.equal(await page.locator('#ack').isChecked(),false);assert.equal(await page.locator('#gate').isHidden(),true);
 await page.locator('#study-prefix').fill('1INVALIDO');assert.equal(await page.locator('#prefix-error').isVisible(),true);
 await page.locator('#ack').check();assert.equal(await page.locator('#review-next').isDisabled(),true);
 await page.locator('#patient-source').selectOption('none');assert.equal(await page.locator('#visits').isDisabled(),true);assert.equal(await page.locator('#visits').isChecked(),false);assert.match(await page.locator('#preview').innerText(),/ID_ESTUDIO\s+No se genera/);
 await page.locator('#patient-source').selectOption('NHC');await page.locator('#study-prefix').fill('PAC');
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
 assert.equal(overflow,false);assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);assert.deepEqual(downloads,[]);
 results.push({width,status:'PASS',overflow,errors,outside,downloads});
 if(process.env.QA_SCREENSHOTS){fs.mkdirSync(process.env.QA_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.QA_SCREENSHOTS,'excel-'+width+'.png'),fullPage:true})}
 await page.close();
}
console.log(JSON.stringify(results,null,2));
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
