const { chromium } = require("/srv/kairos-lab/proyectos/laboratorio-privacidad/worktrees/v3-react-vertical-20261123/node_modules/playwright");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
(async () => {
  const root = __dirname;
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const widths = [1440,1280,1120,1024,960,850,768,700,600,480,375,320];
  const results = [];
  fs.mkdirSync(path.join(root,"screenshots"),{recursive:true});
  try {
    for (const width of widths) {
      const p = await browser.newPage({viewport:{width,height:850}});
      const errors=[],external=[],downloads=[];
      p.on("pageerror",e=>errors.push(String(e)));
      p.on("request",r=>{if(!r.url().startsWith("file:"))external.push(r.url())});
      p.on("download",d=>downloads.push(d.suggestedFilename()));
      await p.goto("file://"+path.join(root,"index.html"));
      assert.equal(await p.locator("#rows tr").count(),6,"C2.2 original priorities untouched");
      assert.equal(await p.locator("#c23-pending").innerText(),"396");
      assert.equal(await p.locator("#c23-candidates").innerText(),"174");
      assert.equal(await p.locator("#c23-decided").innerText(),"0");
      assert.equal(await p.locator("#c23-eligible").innerText(),"97 candidatas");
      assert.equal(await p.locator("#c23-excluded").innerText(),"3 excepciones apartadas");
      assert.equal(await p.locator("#c23-members tr").count(),12);
      assert.equal(await p.locator("#c23-sample").isHidden(),true);
      assert.equal(await p.locator("#c23-apply").isDisabled(),true);
      const geom=await p.evaluate(()=>{
        const box=document.querySelector("#c23").getBoundingClientRect();
        const detail=document.querySelector(".c23-detail").getBoundingClientRect();
        const family=document.querySelector(".c23-families").getBoundingClientRect();
        return {doc:document.documentElement.scrollWidth,viewport:innerWidth,sectionLeft:box.left,sectionRight:box.right,detailLeft:detail.left,detailRight:detail.right,familyRight:family.right};
      });
      assert(geom.doc<=width+1,"document overflow at "+width+" "+JSON.stringify(geom));
      assert(geom.detailLeft>=0&&geom.detailRight<=width+1,"panel extends outside viewport "+width+" "+JSON.stringify(geom));
      assert.equal(errors.length,0,JSON.stringify(errors));assert.deepEqual(external,[]);assert.deepEqual(downloads,[]);
      if([1440,960,375,320].includes(width))await p.locator("#c23").screenshot({path:path.join(root,"screenshots","c23-inicial-"+width+".png")});
      if([1440,375,320].includes(width)){
        await p.locator("#c23-class").selectOption("sensitive");
        assert.equal(await p.locator("#c23-apply").isDisabled(),true);
        await p.locator("#c23-select-all").click();
        assert.equal(await p.locator("#c23-selected-count").innerText(),"97 columnas seleccionadas");
        assert.equal(await p.locator("#c23-apply").isDisabled(),true);
        await p.locator(".c23-name").first().click();
        assert.equal(await p.locator("#c23-sample").isHidden(),false);
        assert.match(await p.locator("#c23-sample-value").innerText(),/inventadas|sintético/);
        await p.locator("#c23-confirm").check();
        assert.equal(await p.locator("#c23-apply").isEnabled(),true);
        await p.locator("#c23-apply").click();
        assert.equal(await p.locator("#c23-decided").innerText(),"97");
        assert.equal(await p.locator("#c23-pending").innerText(),"299");
        assert.match(await p.locator("#c23-feedback").innerText(),/97 columnas clasificadas/);
        assert.equal(await p.locator("#gate").isVisible(),true);
        assert.equal(await p.locator("#c23-sample").isHidden(),true);
        await p.locator('[data-c23-group="NAT"]').click();
        assert.equal(await p.locator("#c23-eligible").innerText(),"77 candidatas");
        assert.equal(await p.locator("#c23-excluded").innerText(),"3 excepciones apartadas");
        assert.equal(await p.locator("#c23-sample").isHidden(),true);
        await p.locator("#c23-select-all").click();
        assert.equal(await p.locator("#c23-selected-count").innerText(),"77 columnas seleccionadas");
        await p.locator("#c23-members tr input").first().uncheck();
        assert.equal(await p.locator("#c23-selected-count").innerText(),"76 columnas seleccionadas");
        await p.locator("#c23-class").selectOption("quasi");
        assert.match(await p.locator("#c23-effect").innerText(),/REQUIERE REVISIÓN/);
        await p.locator("#c23-confirm").check();
        await p.locator("#c23-apply").click();
        assert.equal(await p.locator("#c23-decided").innerText(),"173");
        assert.equal(await p.locator("#c23-pending").innerText(),"223");
        await p.locator("#c23-undo").click();
        assert.equal(await p.locator("#c23-decided").innerText(),"97");
        assert.equal(await p.locator("#c23-pending").innerText(),"299");
        await p.locator('[data-c23-group="NAD"]').click();
        assert.match(await p.locator("#c23-members").innerText(),/Clasificada en maqueta/);
        await p.locator('[data-c23-group="OTHER"]').click();
        assert.equal(await p.locator("#c23-group-work").isHidden(),true);
        assert.equal(await p.locator("#c23-other-message").isVisible(),true);
        assert.equal(await p.locator("#c23-apply").isHidden(),true);
        if([1440,375].includes(width))await p.locator("#c23").screenshot({path:path.join(root,"screenshots","c23-estado-final-"+width+".png")});
      }
      results.push({width,...geom,errors,external,downloads,groupEligible97:true,gateDisabled:true});
      await p.close();
    }
    fs.writeFileSync(path.join(root,"qa-results.json"),JSON.stringify(results,null,2)+"\n");
    console.log("PASS",results.length,"responsive widths; three interactive flows (1440/375/320); no external, download, JS, document overflow");
  } finally {await browser.close()}
})().catch(e=>{console.error("C23 QA FAILED",e);process.exitCode=1});
