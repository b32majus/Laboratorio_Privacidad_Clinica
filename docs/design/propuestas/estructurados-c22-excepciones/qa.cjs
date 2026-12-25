const {chromium}=require('/srv/kairos-lab/proyectos/laboratorio-privacidad/worktrees/v3-react-vertical-20261123/node_modules/playwright');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const root=__dirname,browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 const results=[];fs.mkdirSync(path.join(root,'screenshots'),{recursive:true});
 for(const [width,height] of [[1440,900],[375,800],[320,740]]){
  const page=await browser.newPage({viewport:{width,height}});
  const errors=[],external=[],downloads=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('request',r=>{if(!r.url().startsWith('file://'))external.push(r.url())});
  page.on('download',d=>downloads.push(d.suggestedFilename()));
  await page.goto('file://'+path.join(root,'index.html'));
  assert.equal(await page.locator('#rows tr').count(),6);
  assert.match(await page.locator('#page-caption').innerText(),/de 6/);
  assert.equal(await page.locator('#n-changed').innerText(),'0');
  assert.equal(await page.locator('#plan-none').innerText(),'400');
  assert.equal(await page.locator('#gate').isVisible(),true);
  await page.screenshot({path:path.join(root,'screenshots','inicio-'+width+'.png'),fullPage:true});
  const search=page.locator('#search');
  await search.fill('DNI');
  assert.equal(await page.locator('#rows tr').count(),1);
  assert.equal(await page.locator('#rows tr .colname').innerText(),'DNI');
  await page.locator('#rows tr .colname').click();
  assert.match(await page.locator('#inspect-signal').innerText(),/Sugerida: eliminar/);
  assert.equal(await page.locator('#examples tr').first().locator('td').nth(1).innerText(),'••••••');
  await page.locator('#reveal').click();
  assert.equal(await page.locator('#examples tr').count(),20);
  assert.match(await page.locator('#examples').innerText(),/12345678Z/);
  await page.locator("#sample-next").click();
  assert.match(await page.locator("#sample-caption").innerText(),/21–40 de 120/);
  assert.match(await page.locator("#examples tr").first().innerText(),/^21/);
  await page.locator("#sample-prev").click();
  await page.locator('#reveal').click();
  assert.doesNotMatch(await page.locator('#examples').innerText(),/12345678Z/);
  await search.fill('');
  await page.locator('[data-filter="suggested"]').click();
  assert.equal(await page.locator('#rows tr').count(),4);
  await page.locator('#select-page').check();
  assert.equal(await page.locator('#selected').innerText(),'4 columnas seleccionadas');
  await page.locator('#bulk').selectOption('remove');
  await page.locator('#apply').click();
  assert.equal(await page.locator('#n-changed').innerText(),'4');
  assert.equal(await page.locator('#plan-remove').innerText(),'4');
  assert.equal(await page.locator('#plan-none').innerText(),'396');
  assert.equal(await page.locator('#selected').innerText(),'0 columnas seleccionadas');
  await page.screenshot({path:path.join(root,'screenshots','seleccion-'+width+'.png'),fullPage:true});
  await page.locator('[data-filter="attention"]').click();
  assert.equal(await page.locator('#rows tr').count(),2);
  await page.locator('select[aria-label="Tratamiento de OBSERVACIONES"]').selectOption('text');
  assert.equal(await page.locator('#plan-text').innerText(),'1');
  await page.locator('[data-filter="changed"]').click();
  assert.equal(await page.locator('#rows tr').count(),5);
  await page.locator('[data-filter="all"]').click();
  assert.equal(await page.locator("#rows tr").count(),50);
  await page.locator('#next').click();
  assert.match(await page.locator('#page-caption').innerText(),/51–100 de 400/);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
  assert.equal(overflow,false);
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(downloads,[]);
  await page.locator('#open-plan').click();
  await page.screenshot({path:path.join(root,'screenshots','plan-'+width+'.png'),fullPage:true});
  // V4 ID_ESTUDIO simulation: one explicit patient authority, prefix+visits,
  // refuses invalid values and never changes previous treatments silently.
  assert.equal(await page.locator('#include-visits').isDisabled(),true);
  assert.match(await page.locator('#id-rows').innerText(),/Selecciona una columna/);
  await page.locator('#patient-source').selectOption('0');
  assert.equal(await page.locator('#patient-source').inputValue(),'');
  assert.match(await page.locator('#authority-error').innerText(),/ya tiene un tratamiento manual/);
  assert.equal(await page.locator('#plan-remove').innerText(),'4');
  // Remove the already-set manual action explicitly, then select patient ID.
  await page.locator('#search').fill('ID_PACIENTE');
  await page.locator('#rows select[aria-label="Tratamiento de ID_PACIENTE"]').selectOption('');
  await page.locator('#patient-source').selectOption('0');
  assert.equal(await page.locator('#patient-source').inputValue(),'0');
  assert.equal(await page.locator('#include-visits').isEnabled(),true);
  assert.equal(await page.locator('#include-visits').isChecked(),true);
  assert.match(await page.locator('#id-rows').innerText(),/PAC_001 · Visita 1/);
  assert.match(await page.locator('#id-rows').innerText(),/PAC_001 · Visita 2/);
  assert.match(await page.locator('#id-rows').innerText(),/PAC_002 · Visita 1/);
  assert.equal(await page.locator('#rows select[aria-label="Tratamiento de ID_PACIENTE"]').isDisabled(),true);
  assert.equal(await page.locator('#rows input[aria-label="Seleccionar ID_PACIENTE"]').isDisabled(),true);
  assert.match(await page.locator('#plan-studyid').innerText(),/ID_PACIENTE → PAC_001/);
  const prefix=page.locator('#study-prefix');
  await prefix.fill('T1');
  assert.match(await page.locator('#id-rows').innerText(),/T1_001 · Visita 1/);
  await page.locator('#include-visits').uncheck();
  assert.doesNotMatch(await page.locator('#id-rows').innerText(),/Visita 1/);
  await page.locator('#include-visits').check();
  await prefix.fill('1INSEGURO');
  assert.equal(await prefix.getAttribute('aria-invalid'),'true');
  assert.match(await page.locator('#prefix-error').innerText(),/Prefijo no válido/);
  assert.doesNotMatch(await page.locator('#id-rows').innerText(),/PAC_001|T1_001/);
  await prefix.fill('');
  assert.equal(await prefix.getAttribute('aria-invalid'),'false');
  assert.match(await page.locator('#id-rows').innerText(),/PAC_001 · Visita 1/);
  await page.screenshot({path:path.join(root,'screenshots','identificador-'+width+'.png'),fullPage:true});
  assert.equal(await page.locator('#gate').isVisible(),true);
  await page.locator('#reset').click();
  assert.equal(await page.locator('#patient-source').inputValue(),'');
  assert.equal(await page.locator('#study-prefix').inputValue(),'PAC');
  assert.equal(await page.locator('#include-visits').isDisabled(),true);
  assert.equal(await page.locator('#plan-none').innerText(),'400');
  assert.equal(await page.locator('#n-changed').innerText(),'0');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(downloads,[]);
  results.push({width,columns:400,pageSize:50,identifiedProposals:4,attention:2,bulkAppliedTo:4,
     identityExplicit:true,samePatientStableId:true,prefixConfigurable:true,invalidPrefixBlocked:true,
     previousManualActionNotSilentlyOverwritten:true,visitsConfigurable:true,
     navigation:true,samplesMaskedInitially:true,preview20SyntheticRows:true,gateBlocked:true,
     overflow,errors,external,downloads});
  await page.close();
 }
 // Geometry regression: original design nested cards around inner text and
 // overlapped labels and pseudonyms at desktop, plus horizontal overflow near 960px.
 const layouts=[];
 for(const width of [1440,1280,1120,1024,960,850,768,700,600,480,375,320]){
  for(const prefixText of ['PAC','ABCDEFGHIJ']){
  const page=await browser.newPage({viewport:{width,height:900}});
  await page.goto('file://'+path.join(root,'index.html'));
  await page.locator('#patient-source').selectOption('0');
  await page.locator('#study-prefix').fill(prefixText);
  const m=await page.evaluate(()=>{
   const rect=el=>el.getBoundingClientRect();
   const overlap=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
   const sel=rect(document.querySelector('#patient-source'));
   const prefix=rect(document.querySelector('#study-prefix'));
   const panel=rect(document.querySelector('.identity-example'));
   const cards=[...document.querySelectorAll('.id-rows > span')];
   const validCards=cards.every(card=>{
    const outer=rect(card),label=rect(card.querySelector(':scope > span')),code=rect(card.querySelector(':scope > code'));
    return outer.left>=panel.left-1&&outer.right<=panel.right+1
      &&outer.top>=panel.top-1&&outer.bottom<=panel.bottom+1
      &&!overlap(label,code)
      &&card.querySelector(':scope > code').scrollWidth<=card.querySelector(':scope > code').clientWidth+1;
   });
   return {width:innerWidth,scroll:document.documentElement.scrollWidth,
      inputsOverlap:overlap(sel,prefix),validCards,cards:cards.length,
      panelWidth:Math.round(panel.width),gridColumns:getComputedStyle(document.querySelector('.identity-grid')).gridTemplateColumns};
  });
  m.prefix=prefixText;
  assert.equal(m.scroll<=width+1,true,JSON.stringify(m));
  assert.equal(m.inputsOverlap,false,JSON.stringify(m));
  assert.equal(m.validCards,true,JSON.stringify(m));
  assert.equal(m.cards,3);
  if(prefixText==='PAC'&&[1440,1024,960,768,600,375,320].includes(width))
   await page.screenshot({path:path.join(root,'screenshots','layout-fix-'+width+'.png'),fullPage:true});
  if(prefixText==='ABCDEFGHIJ'&&[1440,960,375].includes(width))
   await page.screenshot({path:path.join(root,'screenshots','layout-fix-long-'+width+'.png'),fullPage:true});
  layouts.push(m);await page.close();
  }
 }
 assert.equal(layouts.length,24);
 fs.writeFileSync(path.join(root,'qa-layout.json'),JSON.stringify(layouts,null,2)+'\n');
 await browser.close();fs.writeFileSync(path.join(root,'qa.json'),JSON.stringify(results,null,2)+'\n');
 console.log(JSON.stringify(results));
})().catch(e=>{console.error(e);process.exitCode=1});
