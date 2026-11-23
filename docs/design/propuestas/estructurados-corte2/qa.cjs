/* Test de diseño offline D-025 C2: únicamente datos y navegación sintéticos. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
(async () => {
  const root = __dirname;
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const results = [];
  fs.mkdirSync(path.join(root, 'screenshots'), { recursive: true });
  for (const [width, height] of [[1440, 900], [375, 800]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [], external = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('request', r => {
      if (!r.url().startsWith('file://')) external.push(r.url());
    });
    await page.goto('file://' + path.join(root, 'index.html'));
    await page.screenshot({ path: path.join(root, 'screenshots', 'carga-' + width + '.png'), fullPage: true });
    await page.click('#demo-load');
    const initial = Number(await page.locator('#remaining').innerText());
    const columns = await page.locator('#columns tr').count();
    assert.equal(columns, 32);
    assert.equal(initial, 19);
    assert.equal(await page.locator('#prefix-preview').innerText(), 'PAC_001');
    assert.equal(await page.locator('#visit').isDisabled(), true);
    assert.equal(await page.locator('#visit').isChecked(), false);
    assert.equal(await page.locator('#action option[value="keep"]').isDisabled(), true);
    await page.screenshot({ path: path.join(root, 'screenshots', 'config-' + width + '.png'), fullPage: true });

    await page.locator('#patientId').selectOption('ID_PACIENTE_ORIGEN');
    assert.equal(await page.locator('#visit').isEnabled(), true);
    assert.equal(await page.locator('#visit').isChecked(), true);
    assert.match(await page.locator('#example-patients').innerText(), /Visita 2/);
    await page.locator('#prefix').fill('HS1');
    assert.equal(await page.locator('#prefix-preview').innerText(), 'HS1_001');
    assert.match(await page.locator('#example-patients').innerText(), /HS1_002/);
    await page.locator('#prefix').fill('1INVALIDO');
    assert.equal(await page.locator('#prefix').getAttribute('aria-invalid'), 'true');
    assert.match(await page.locator('#prefix-error').innerText(), /Prefijo no válido/);
    await page.locator('#prefix').fill('');
    assert.equal(await page.locator('#prefix-preview').innerText(), 'PAC_001');
    await page.locator('#visit').uncheck();
    assert.doesNotMatch(await page.locator('#example-patients').innerText(), /Visita 2/);
    await page.locator('#visit').check();
    assert.match(await page.locator('#example-patients').innerText(), /Visita 2/);

    await page.locator('details.help').first().locator('summary').click();
    assert.equal(await page.locator('details.help').first().getAttribute('open'), '');
    assert.match(await page.locator('details.help').first().innerText(), /Cuasi-identificador/);
    await page.locator('details.help').nth(1).locator('summary').click();
    assert.match(await page.locator('details.help').nth(1).innerText(), /Procesar como texto/);
    await page.screenshot({ path: path.join(root, 'screenshots', 'ayudas-' + width + '.png'), fullPage: true });

    await page.locator('#classify').selectOption('sensitive');
    const after = Number(await page.locator('#remaining').innerText());
    assert.equal(after, 18);
    await page.click('#show-pending');
    const visiblePending = await page.locator('#columns tr').count();
    assert.equal(visiblePending, 18);

    const inspectorOrder = await page.evaluate(() => ({
      inspectorTop: document.querySelector('.inspector').getBoundingClientRect().top,
      tablePanelTop: document.querySelector('.two > section').getBoundingClientRect().top
    }));
    if (width === 375) assert.ok(inspectorOrder.inspectorTop < inspectorOrder.tablePanelTop);
    else assert.ok(Math.abs(inspectorOrder.inspectorTop - inspectorOrder.tablePanelTop) < 10);
    await page.click('#preview-result'); // It remains available with unresolved rows.
    assert.equal(await page.locator('#view-result').isVisible(), true);
    assert.equal(await page.locator('#view-config').isVisible(), false);
    const disabled = await page.getByRole('button', { name: 'Descargar Excel seguro' }).isDisabled();
    assert.equal(disabled, true);
    assert.match(await page.locator('#result-id-example').innerText(), /PAC_001/);
    await page.screenshot({ path: path.join(root, 'screenshots', 'resultado-' + width + '.png'), fullPage: true });
    await page.click('#back-config');
    assert.equal(await page.locator('#view-config').isVisible(), true);
    await page.click('#preview-result-bottom');
    assert.equal(await page.locator('#view-result').isVisible(), true);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(overflow, false);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    results.push({ width, columns, initial, after, visiblePending,
      editablePrefix: true, invalidPrefixBlocked: true, visitToggle: true,
      contextualHelp: true, resultFromTopAndBottom: true,
      disabled, overflow, errors, external });
    await page.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(root, 'qa-resultado.json'), JSON.stringify(results, null, 2) + '\n');
  console.log(JSON.stringify(results));
})().catch(e => { console.error(e); process.exitCode = 1; });
