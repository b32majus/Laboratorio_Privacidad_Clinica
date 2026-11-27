import { test, expect } from "./harness/fixtures";
import { buildHighVolumeText } from "./harness/flows";

for (const viewport of [{width:1440,height:900},{width:375,height:800}]) {
  test("B1 · Revisar lleva al inspector y conserva el borrador · " + viewport.width, async ({page}) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("textbox",{name:"Pegar texto"}).fill(buildHighVolumeText());
    await page.getByRole("button",{name:"Crear trabajo",exact:true}).click();
    const treatment=page.getByRole("region",{name:"Tratamientos por categoría"});
    const inspector=page.getByRole("complementary",{name:"Inspector del hallazgo"});
    if (viewport.width===375) {
      await page.getByRole("button",{name:/^Hallazgos 24$/}).click();
    }
    await treatment.getByRole("button",{name:"Revisar 12345670A",exact:true}).click();
    await expect(inspector).toBeFocused();
    await expect(inspector).toContainText("12345670A");
    await inspector.getByLabel("Sustitución",{exact:true}).fill("CODIGO-SINTETICO");
    await treatment.getByRole("button",{name:"Revisar 600-123-450",exact:true}).click();
    await expect(inspector).toContainText(/borrador sin guardar/);
    await expect(inspector.getByLabel("Sustitución",{exact:true})).toHaveValue("CODIGO-SINTETICO");
  });
}
