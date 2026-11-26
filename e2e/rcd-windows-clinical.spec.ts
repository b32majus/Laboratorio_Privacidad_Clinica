import { readFileSync } from "node:fs";
import { test, expect } from "./harness/fixtures";
import { openDetailedReview } from "./harness/flows";
const clinical = "Diagnóstico: asma bronquial. Sin fiebre. Budesonida 200 mcg cada 12 horas. Hb 12,4 g/dL.";
const source = "Paciente J. R. M., varón, 54 años. Atendido por Dra. M. R.\n" + clinical;
for (const [policy, exact] of [["Estándar",true],["IA externa",true],["Estricta",false],["Investigación longitudinal",false]] as const) {
  test("Windows T524 retest: explicit initials and scoped age — " + policy, async ({page}) => {
    await page.goto("/");
    await page.getByRole("button",{name:"Elegir política"}).click();
    await page.getByRole("radio",{name:new RegExp("^"+policy)}).click();
    await page.getByRole("button",{name:"Usar esta política"}).click();
    await page.getByRole("textbox",{name:"Pegar texto"}).fill(source);
    await page.getByRole("button",{name:"Crear trabajo"}).click();
    await openDetailedReview(page);
    const hits=page.getByRole("list",{name:"Hallazgos",exact:true});
    const inspector=page.getByRole("complementary",{name:"Inspector del hallazgo"});
    for(const marker of [/J\. R\. M\./,/M\. R\./]){
      await hits.getByRole("button",{name:marker}).click();
      await inspector.getByRole("button",{name:"Aceptar detección",exact:true}).click();
    }
    await hits.getByRole("button",{name:/54 años/}).click();
    const control=inspector.getByRole("combobox",{name:"Conservación clínica exacta"});
    if(exact){
      await expect(control).toBeVisible();
      const confirm=inspector.getByRole("button",{name:"Confirmar conservación clínica"});
      await expect(confirm).toBeDisabled();
      await control.selectOption("exact-age");
      await confirm.click();
    }else{
      await expect(control).toHaveCount(0);
      await inspector.getByRole("button",{name:"Aceptar detección",exact:true}).click();
    }
    await page.getByRole("button",{name:"Comprobación de privacidad",exact:true}).click();
    await page.getByRole("button",{name:"Ir al resultado",exact:true}).click();
    const [download]=await Promise.all([page.waitForEvent("download"),page.getByRole("button",{name:"Descargar como TXT (.txt)",exact:true}).click()]);
    const text=readFileSync(await download.path(),"utf8");
    expect(text).not.toContain("J. R. M.");
    expect(text).not.toContain("M. R.");
    expect(text).toContain(clinical);
    expect(text).toContain(exact?"54 años":"50–59 años");
  });
}
