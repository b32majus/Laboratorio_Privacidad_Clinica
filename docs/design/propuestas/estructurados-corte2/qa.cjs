/* Reproducción visual offline de maqueta D-025 C2; nunca datos reales. */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
(async () => {
  const root = __dirname;
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const results = [];
  fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  for (const [width, height] of [[1440, 900], [375, 800]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    const external = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('request', (r) => {
      if (!r.url().startsWith('file://')) external.push(r.url());
    });
    await page.goto('file://' + path.join(root, 'index.html'));
    await page.screenshot({ path: path.join(root, 'screenshots', 'carga-' + width + '.png'), fullPage: true });
    await page.click('#demo-load');
    const initial = Number(await page.locator('#remaining').innerText());
    const columns = await page.locator('#columns tr').count();
    await page.screenshot({ path: path.join(root, 'screenshots', 'config-' + width + '.png'), fullPage: true });
    await page.selectOption('#classify', 'sensitive');
    const after = Number(await page.locator('#remaining').innerText());
    await page.click('#show-pending');
    const visiblePending = await page.locator('#columns tr').count();
    await page.click('#preview-result');
    await page.screenshot({ path: path.join(root, 'screenshots', 'resultado-' + width + '.png'), fullPage: true });
    const disabled = await page.getByRole('button', { name: 'Descargar Excel seguro' }).isDisabled();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    const result = { width, columns, initial, after, visiblePending, disabled, overflow, errors, external };
    results.push(result);
    if (columns !== 32 || initial !== 19 || after !== 18 || visiblePending !== 18 ||
        !disabled || overflow || errors.length || external.length) throw Error(JSON.stringify(result));
    await page.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(root, 'qa-resultado.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify(results));
})().catch((e) => { console.error(e); process.exitCode = 1; });
