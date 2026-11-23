const {chromium}=require('/srv/kairos-lab/proyectos/laboratorio-privacidad/worktrees/v3-react-vertical-20261123/node_modules/playwright');
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
(async()=>{
const root=__dirname;
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const results=[];
fs.mkdirSync(path.join(root,'screenshots'),{recursive:true});
for(const [width,height] of [[1440,900],[375,800],[320,740]]){
 const page=await browser.newPage({viewport:{width,height}});
 const errors=[],external=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('request',r=>{if(!r.url().startsWith('file://'))external.push(r.url())});
 await page.goto('file://'+path.join(root,'index.html'));
 const txt=async sel=>(await page.locator(sel).innerText()).trim();
 assert.equal(await txt('#n-pending'),'7');assert.equal(await txt('#col-title'),'SEXO');
 assert.equal(await page.locator('#date-section').isHidden(),true);
 assert.equal(await page.locator('#confirm').isDisabled(),true);
 await page.screenshot({path:path.join(root,'screenshots','inicio-'+width+'.png'),fullPage:true});
 await page.locator('#overview-toggle').click();
 assert.equal(await page.locator('#table-rows tr').count(),9);
 assert.match(await txt('#table-rows'),/Preparada por regla/);
 await page.locator('#overview-toggle').click();
 await page.locator('#skip').click();
 assert.equal(await txt('#col-title'),'FECHA_VISITA');
 assert.equal(await txt('#n-pending'),'7');
 assert.equal(await page.locator('#date-section').isVisible(),true);
 await page.locator('#class-choices input[value=quasi]').check();
 assert.equal(await page.locator('#confirm').isDisabled(),true);
 await page.locator('#date-choices input[value=visit]').check();
 assert.equal(await page.locator('#confirm').isEnabled(),true);
 await page.locator('#confirm').click();
 assert.equal(await txt('#col-title'),'HLA_B27');
 assert.equal(await txt('#n-confirmed'),'1');
 assert.equal(await txt('#n-pending'),'6');
 await page.screenshot({path:path.join(root,'screenshots','revisando-'+width+'.png'),fullPage:true});
 await page.locator('#class-choices input[value=sensitive]').check();
 await page.locator('#action-choices input[value=keep]').check();
 await page.locator('#confirm').click();
 assert.equal(await txt('#col-title'),'OBSERVACIONES');
 assert.equal(await page.locator('#class-choices input[value=unknown]').isChecked(),true);
 assert.equal(await page.locator('#action-choices input[value=text]').count(),1);
 await page.locator('#action-choices input[value=text]').check();
 assert.equal(await page.locator('#confirm').isEnabled(),true);
 await page.locator('#confirm').click();
 assert.equal(await txt('#col-title'),'CENTRO');
 await page.locator('#previous').click();
 assert.equal(await txt('#col-title'),'OBSERVACIONES');
 await page.locator('#overview-toggle').click();
 const row=page.locator('#table-rows tr').filter({hasText:'OBSERVACIONES'});
 assert.match(await row.innerText(),/Confirmada por ti/);
 await page.locator('#overview-toggle').click();
 await page.locator('#class-choices input[value=sensitive]').check();
 assert.equal(await txt('#n-pending'),'5'); // edited a confirmed decision, now pending again
 assert.equal(await page.locator('#confirm').isDisabled(),true);
 await page.locator('#action-choices input[value=text]').check();
 await page.locator('#confirm').click();
 // This is an example; complete remaining pending columns with synthetic explicit decisions.
 for(let i=0;i<18;i++){
  if(await page.locator('#done-panel').isVisible())break;
  const current=await txt('#col-title');
  if(current==='SEXO'||current==='CENTRO'){
    await page.locator('#class-choices input[value=quasi]').check();
    await page.locator('#action-choices input[value=pseudonymize]').check();
  }else if(current==='HLA_B27'||current==='DIAGNOSTICO_SECUNDARIO'){
    await page.locator('#class-choices input[value=sensitive]').check();
    await page.locator('#action-choices input[value=keep]').check();
  }else if(current==='CATEGORIA'){
    await page.locator('#class-choices input[value=insensitive]').check();
    await page.locator('#action-choices input[value=keep]').check();
  }else if(current==='OBSERVACIONES'){
    await page.locator('#action-choices input[value=text]').check();
  }else if(current==='FECHA_VISITA'){
    await page.locator('#class-choices input[value=quasi]').check();
    await page.locator('#date-choices input[value=visit]').check();
  }else throw Error('Unexpected synthetic column '+current);
  assert.equal(await page.locator('#confirm').isEnabled(),true);
  await page.locator('#confirm').click();
 }
 assert.equal(await page.locator('#done-panel').isVisible(),true);
 assert.equal(await txt('#n-pending'),'0');
 assert.match(await txt('#done-panel'),/control de privacidad/);
 await page.screenshot({path:path.join(root,'screenshots','final-'+width+'.png'),fullPage:true});
 await page.locator('#finish-table').click();
 assert.equal(await page.locator('#overview-body').isVisible(),true);
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
 assert.equal(overflow,false);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 results.push({width,syntheticColumns:9,pendingInitially:7,pendingAfter:0,
  skipWithoutApproval:true,dateOnlyForCandidate:true,freeTextRoute:true,
  confirmedVsRuleDistinct:true,finishWithoutDownload:true,overflow,errors,external});
 await page.close();
}
await browser.close();
fs.writeFileSync(path.join(root,'qa-resultado.json'),JSON.stringify(results,null,2)+'\n');
console.log(JSON.stringify(results));
})().catch(e=>{console.error(e);process.exitCode=1});
