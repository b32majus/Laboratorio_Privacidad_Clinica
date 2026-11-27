import { readFileSync } from "node:fs";
import { test, expect } from "./harness/fixtures";
import { openDetailedReview } from "./harness/flows";

const clinical = "Sin fiebre. Budesonida 200 mcg cada 12 horas.";
const forms = [
  ["Paciente (J. R. M.)", "Paciente ()"],
  ["Paciente — J. R. M. —", "Paciente —  —"],
  ["Paciente «J. R. M.»", "Paciente «»"],
  ["Paciente [J. R. M.]", "Paciente []"],
  ["Paciente/J. R. M./", "Paciente//"],
] as const;

for (const [source, expected] of forms) {
  test("D1 protects delimited initials: " + source, async ({page}) => {
    await page.goto("/");
    await page.getByRole("textbox",{name:"Pegar texto"}).fill(source + ". " + clinical);
    await page.getByRole("button",{name:"Crear trabajo"}).click();
    await openDetailedReview(page);
    await page.getByRole("list",{name:"Hallazgos",exact:true}).getByRole("button",{name:/J\. R\. M\./}).click();
    const inspector=page.getByRole("complementary",{name:"Inspector del hallazgo"});
    await inspector.getByRole("button",{name:"Aceptar detección",exact:true}).click();
    await page.getByRole("button",{name:"Comprobación de privacidad",exact:true}).click();
    await page.getByRole("button",{name:"Ir al resultado",exact:true}).click();
    const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Descargar como TXT (.txt)",exact:true}).click()]);
    const out=readFileSync(await download.path(),"utf8");
    expect(out).not.toContain("J. R. M.");
    expect(out).toContain(expected);
    expect(out).toContain(clinical);
  });
}

for (const policy of ["Estándar","IA externa","Estricta","Investigación longitudinal"]) {
  test("D1 resolves ambiguous pressure explicitly — " + policy, async ({page}) => {
    await page.goto("/");
    await page.getByRole("button",{name:"Elegir política"}).click();
    await page.getByRole("radio",{name:new RegExp("^"+policy)}).click();
    await page.getByRole("button",{name:"Usar esta política"}).click();
    await page.getByRole("textbox",{name:"Pegar texto"}).fill("Paciente T. A. 120/80 mmHg. " + clinical);
    await page.getByRole("button",{name:"Crear trabajo"}).click();
    await openDetailedReview(page);
    await page.getByRole("list",{name:"Hallazgos",exact:true}).getByRole("button",{name:/T\. A\./}).click();
    const inspector=page.getByRole("complementary",{name:"Inspector del hallazgo"});
    await expect(inspector.getByText(/Si son iniciales de una persona/)).toBeVisible();
    await inspector.getByLabel("Sustitución",{exact:true}).fill("tensión arterial");
    await inspector.getByRole("button",{name:"Aplicar modificación",exact:true}).click();
    await page.getByRole("button",{name:"Comprobación de privacidad",exact:true}).click();
    await page.getByRole("button",{name:"Ir al resultado",exact:true}).click();
    const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Descargar como TXT (.txt)",exact:true}).click()]);
    const out=readFileSync(await download.path(),"utf8");
    expect(out).not.toContain("T. A.");
    expect(out).toContain("Paciente tensión arterial 120/80 mmHg. " + clinical);
  });
}

for (const policy of ["Estándar","IA externa","Estricta","Investigación longitudinal"]) {
  test("D1 distinct clinical pressure occurrence remains downloadable — " + policy, async ({page}) => {
    const original="Paciente T.A. 120/80 mmHg. En el control, T.A. 118/76 mmHg.";
    await page.goto("/");
    await page.getByRole("button",{name:"Elegir política"}).click();
    await page.getByRole("radio",{name:new RegExp("^"+policy)}).click();
    await page.getByRole("button",{name:"Usar esta política"}).click();
    await page.getByRole("textbox",{name:"Pegar texto"}).fill(original);
    await page.getByRole("button",{name:"Crear trabajo"}).click();
    await openDetailedReview(page);
    const hit=page.getByRole("list",{name:"Hallazgos",exact:true}).getByRole("button",{name:/T\.A\./});
    await expect(hit).toHaveCount(1);
    await hit.click();
    const inspector=page.getByRole("complementary",{name:"Inspector del hallazgo"});
    await inspector.getByLabel("Sustitución",{exact:true}).fill("tensión arterial");
    await inspector.getByRole("button",{name:"Aplicar modificación",exact:true}).click();
    await page.getByRole("button",{name:"Comprobación de privacidad",exact:true}).click();
    await page.getByRole("button",{name:"Ir al resultado",exact:true}).click();
    const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Descargar como TXT (.txt)",exact:true}).click()]);
    expect(readFileSync(await download.path(),"utf8")).toBe(original.replace("T.A.","tensión arterial"));
  });
}

test("D1 blocks export if a manual edit destroys the clinical context boundary", async ({page}) => {
  const source = "Paciente T.A. 120/80 mmHg. En el control, T.A. normal.";
  await page.goto("/");
  await page.getByRole("textbox",{name:"Pegar texto"}).fill(source);
  await page.getByRole("button",{name:"Crear trabajo"}).click();
  await openDetailedReview(page);
  await page.getByRole("list",{name:"Hallazgos",exact:true}).getByRole("button",{name:/T\.A\./}).click();
  const inspector=page.getByRole("complementary",{name:"Inspector del hallazgo"});
  const modify=async(value:string)=>{
    await inspector.getByLabel("Sustitución",{exact:true}).fill(value);
    await inspector.getByRole("button",{name:"Aplicar modificación",exact:true}).click();
  };
  await modify("tensión arterial");
  const mark=page.getByRole("button",{name:"Marcar dato no detectado"});
  await mark.scrollIntoViewIfNeeded();
  await mark.focus();
  const selected=await page.getByRole("group",{name:"Texto del documento con hallazgos"}).evaluate((group,end)=>{
    const anchor=Array.from(group.querySelectorAll<HTMLElement>("[data-source-start]")).find(n=>Number(n.dataset.sourceStart)<=end-1 && Number(n.dataset.sourceStart)+(n.textContent??"").length>=end);
    if(!anchor?.firstChild) throw new Error("No endpoint found");
    const localEnd=end-Number(anchor.dataset.sourceStart);
    const range=document.createRange(), selection=window.getSelection()!;
    range.setStart(anchor.firstChild,localEnd-1);
    range.setEnd(anchor.firstChild,localEnd);
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  },source.length);
  expect(selected).toBe(".");
  await mark.press("Enter");
  const form=page.getByRole("form",{name:"Marcar dato"});
  await expect(form.getByRole("region",{name:"Texto seleccionado"})).toHaveText(".");
  await form.getByLabel("Tipo de dato").fill("IDENTIFICADOR");
  await form.getByRole("button",{name:"Añadir dato marcado"}).press("Enter");
  await page.getByRole("button",{name:"Revisar dato marcado"}).press("Enter");
  await modify("mente llega temprano.");
  await page.getByRole("button",{name:"Comprobación de privacidad",exact:true}).click();
  await expect(page.getByText(/Posible identificador original conservado/)).toBeVisible();
  await page.getByRole("button",{name:"Ir al resultado",exact:true}).click();
  // Blocked Safe output omits the export action, rather than rendering a disabled button.
  await expect(page.getByRole("button",{name:"Descargar como TXT (.txt)",exact:true})).toHaveCount(0);
});
