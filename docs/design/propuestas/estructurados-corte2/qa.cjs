/* QA offline D-025 C2. No archivos clínicos; todos los valores son ficticios. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('path');
const fs=require('fs');
(async()=>{
const root=__dirname, browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const results=[];
for(const [width,height] of [[1440,900],[375,800]]){
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
 const errors=[],external=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('request',r=>{if(!r.url().startsWith('file://'))external.push(r.url())});
 // Independent result is reachable even before the demo has loaded data.
 await page.goto('file://'+path.join(root,'resultado.html'));
 assert.equal(await page.locator('#view-result').isVisible(),true);
 assert.equal(await page.getByRole('button',{name:'Descargar Excel seguro'}).isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'Solicitar auditoría confidencial'}).isDisabled(),true);
 await page.screenshot({path:path.join(root,'screenshots','resultado-'+width+'.png'),fullPage:true});
 await page.goto('file://'+path.join(root,'index.html'));
 assert.equal(await page.locator('a[href="resultado.html"]').count(),4); // Step + load CTA + two links in Configure.
 await page.screenshot({path:path.join(root,'screenshots','carga-'+width+'.png'),fullPage:true});
 await page.getByRole('link',{name:/Ver cómo sería el Resultado/}).click();
 assert.match(page.url(),/resultado\.html$/);
 await page.getByRole('link',{name:/Volver a revisar columnas/}).click();
 assert.match(page.url(),/index\.html#config$/);
 assert.equal(await page.locator('#view-config').isVisible(),true);
 const columns=await page.locator('#columns tr').count(),initial=Number(await page.locator('#remaining').innerText());
 assert.equal(columns,32);assert.equal(initial,19);
 assert.equal(await page.locator('option[value="study-id"]').count(),0);
 assert.equal(await page.locator('#derived-action').isHidden(),true);
 assert.equal(await page.locator('#action option[value="text"]').isDisabled(),true);
 await page.screenshot({path:path.join(root,'screenshots','config-'+width+'.png'),fullPage:true});
 await page.locator('#patientId').selectOption('ID_PACIENTE_ORIGEN');
 await page.locator('#columns tr').first().locator('button').click();
 assert.equal(await page.locator('#derived-action').isVisible(),true);
 assert.equal(await page.locator('#action-edit').isHidden(),true);
 assert.equal(await page.locator('option[value="study-id"]').count(),0);
 // Free-text review is a real V4 path, illustrated only for narrative columns.
 await page.locator('#show-all').click();
 await page.locator('#columns tr').nth(10).locator('button').click();
 assert.equal(await page.locator('#action-edit').isVisible(),true);
 assert.equal(await page.locator('#action option[value="text"]').isDisabled(),true); // Unknown remains blocked.
 await page.locator('#classify').selectOption('sensitive');
 assert.equal(await page.locator('#action option[value="text"]').isDisabled(),false);
 await page.locator('details.help').nth(1).locator('summary').click();
 assert.match(await page.locator('details.help').nth(1).innerText(),/Revisar el texto de las celdas/);
 await page.locator('#action').selectOption('text');
 assert.match(await page.locator('#action-help-current').innerText(),/comentarios u observaciones/);
 await page.locator('#prefix').fill('HS1');
 assert.equal(await page.locator('#prefix-preview').innerText(),'HS1_001');
 await page.locator('#prefix').fill('1INVALIDO');
 assert.equal(await page.locator('#prefix').getAttribute('aria-invalid'),'true');
 await page.locator('#prefix').fill('');
 assert.equal(await page.locator('#prefix-preview').innerText(),'PAC_001');
 await page.locator('#visit').uncheck();
 assert.doesNotMatch(await page.locator('#example-patients').innerText(),/Visita 2/);
 await page.locator('#visit').check();
 assert.match(await page.locator('#example-patients').innerText(),/Visita 2/);
 await page.locator('details.help').first().locator('summary').click();
 await page.screenshot({path:path.join(root,'screenshots','ayudas-'+width+'.png'),fullPage:true});
 await page.locator('#columns tr').nth(2).locator('button').click();
 await page.locator('#classify').selectOption('sensitive');
 const after=Number(await page.locator('#remaining').innerText());assert.equal(after,17); // 19-2: comments + date
 await page.locator('#show-pending').click();
 const visiblePending=await page.locator('#columns tr').count();
 assert.equal(visiblePending,17);
 // The top CTA navigates to real file, not a hidden display panel.
 await page.locator('#preview-result').click();
 assert.match(page.url(),/resultado\.html$/);
 assert.equal(await page.locator('#view-result').isVisible(),true);
 await page.getByRole('link',{name:/Volver a revisar columnas/}).click();
 assert.match(page.url(),/index\.html#config$/);
 await page.locator('#preview-result-bottom').click();
 assert.match(page.url(),/resultado\.html$/);
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
 assert.equal(overflow,false);assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 results.push({width,columns,initial,after,visiblePending,derivedNotSelectable:true,
   freeTextExplained:true,independentResult:true,resultFromLoadTopAndBottom:true,
   noDownloads:true,overflow,errors,external});
 await page.close();
}
await browser.close();
fs.writeFileSync(path.join(root,'qa-resultado.json'),JSON.stringify(results,null,2)+'\n');
console.log(JSON.stringify(results));
})().catch(e=>{console.error(e);process.exitCode=1});
