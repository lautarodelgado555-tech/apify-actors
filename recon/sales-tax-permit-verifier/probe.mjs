// Recon round 2: open each state's verification screen, fill the form generically and submit, recording every step.
// Text inputs get a made-up permit number (or a business name when the label asks for a name), selects get the
// sales-tax option, "single license?" radios get Yes. Output: out/<state>/<case>-step<N>.{json,html,png}
import fs from 'node:fs';
import pw from 'playwright';

const ROOT = 'recon/sales-tax-permit-verifier/out';
const ONLY = (process.env.STATES || '').split(',').filter(Boolean);
const PORTALS = [
  { st: 'GA', url: 'https://gtc.dor.ga.gov/_/', link: 'Verify Sales Tax ID(s)', cases: { bad: '123456789' } },
  { st: 'ID', url: 'https://tap.tax.idaho.gov/_/', link: 'Validate a Business Permit', cases: { bad: '123456789' } },
  { st: 'MS', url: 'https://tap.dor.ms.gov/_/', link: 'Verify a Permit Number', cases: { bad: '123456789' } },
  { st: 'NV', url: 'https://mynvtax.nv.gov/tap/_/', link: 'Verify a License or Permit', cases: { bad: '1234567890-123' } },
  { st: 'AR', url: 'https://atap.arkansas.gov/_/', link: 'Validate Sales Tax Permit/Certificate/Farm ID Card', cases: { bad: '123456789' } },
  { st: 'CA', url: 'https://onlineservices.cdtfa.ca.gov/_/', link: 'Verify a Permit, License or Account', cases: { bad: '123456789' } },
  { st: 'CO', url: 'https://www.colorado.gov/revenueonline/_/', link: 'Verify a License or Exemption Certificate', cases: { bad: '12345678' } },
  { st: 'ND', url: 'https://tap.tax.nd.gov/_/', link: 'Sales & Use Permit Inquiry', cases: { bad: '123456789' } },
  { st: 'WI', url: 'https://tap.revenue.wi.gov/mta/_/', link: 'Search for Sales Tax Certificate of Exempt Status', cases: { bad: '456123456789', name: 'WALMART' } },
  { st: 'IL', url: 'https://mytax.illinois.gov/_/', link: 'Verify a Registered Business', cases: { bad: '12345678', name: 'WALMART' } },
  { st: 'IL-E', url: 'https://mytax.illinois.gov/_/', link: 'Verify a Sales Tax Exemption number (E-number)', cases: { bad: 'E99999999' } },
  { st: 'ME', url: 'https://revenue.maine.gov/_/', link: 'Sales and Service Provider Tax Resale and Exemption Lookup', cases: { bad: '1234567' } },
  { st: 'HI', url: 'https://hitax.hawaii.gov/_/', link: 'Search Tax Licenses', cases: { bad: 'GE-123-456-7890-01', name: 'WALMART' } },
  { st: 'AL', url: 'https://myalabamataxes.alabama.gov/tap/_/', link: 'Verify an Exemption Certificate', cases: { bad: '123456789' } },
  { st: 'NC', url: 'https://eservices.dor.nc.gov/salesdatabase/', link: null, cases: { bad: '123456789', name: 'WALMART' } },
  { st: 'AZ', url: 'https://www.aztaxes.gov/Home/LicenseVerification', link: null, cases: { bad: '12345678' } },
  { st: 'FL', url: 'https://verify-taxcerts.floridarevenue.com/', link: null, cases: { bad: '1234567890123' } },
].filter((p) => !ONLY.length || ONLY.includes(p.st));

const BUTTON_RE = /^(search( permit)?|next|verify|submit|look ?up|validate|continue|go)$/i;

async function snapshot(page) {
  return page.evaluate(() => {
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    const labelFor = (el) => {
      if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return l.innerText.trim(); }
      return (el.closest('label') || {}).innerText?.trim() || el.getAttribute('aria-label') || el.placeholder || el.name || '';
    };
    const tables = [...document.querySelectorAll('table')].filter(vis).map((t) => [...t.rows].slice(0, 12).map((r) => [...r.cells].map((c) => c.innerText.trim().slice(0, 80))));
    return {
      url: location.href, title: document.title,
      inputs: [...document.querySelectorAll('input,select,textarea')].filter(vis).map((el) => ({
        tag: el.tagName, type: el.type, id: el.id, name: el.name, label: labelFor(el), value: el.value,
        options: el.tagName === 'SELECT' ? [...el.options].map((o) => `${o.value}=${o.text}`).slice(0, 40) : undefined,
      })),
      buttons: [...document.querySelectorAll('button,a,input[type=submit],input[type=button]')].filter(vis)
        .map((el) => ({ id: el.id, text: (el.innerText || el.value || '').trim().replace(/\s+/g, ' ').slice(0, 60) })).filter((b) => b.text),
      captcha: !!document.querySelector('iframe[src*="recaptcha"],iframe[src*="hcaptcha"],.g-recaptcha,.h-captcha,[class*="turnstile"],img[src*="aptcha"]'),
      tables,
      text: document.body.innerText.replace(/\n{3,}/g, '\n\n').slice(0, 5000),
    };
  });
}

async function fillVisible(page, value, name) {
  const els = await page.locator('input:visible, select:visible, textarea:visible').all();
  for (const el of els) {
    const info = await el.evaluate((e) => {
      const l = e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`);
      return { tag: e.tagName, type: e.type, label: ((l && l.innerText) || e.getAttribute('aria-label') || e.placeholder || e.name || '').trim(), value: e.value };
    });
    try {
      if (info.tag === 'SELECT') {
        const opts = await el.evaluate((e) => [...e.options].map((o) => ({ v: o.value, t: o.text })));
        const pick = opts.find((o) => /sales (&|and) use (tax )?permit|seller'?s permit|sales and use tax$|^sales tax|sales permit|sales & use/i.test(o.t))
          || opts.find((o) => /sales/i.test(o.t)) || opts.find((o) => o.v);
        if (pick && !info.value) await el.selectOption(pick.v);
      } else if (info.type === 'radio') {
        if (/^yes$/i.test(info.label)) await el.check();
      } else if (['text', 'search', 'number', ''].includes(info.type) && !info.value && !/search$/i.test(info.label)) {
        const v = /name|dba/i.test(info.label) ? (name || 'WALMART') : value;
        if (/combobox/i.test((await el.getAttribute('role')) || '') || /permit type/i.test(info.label)) {
          await el.click(); await page.waitForTimeout(600);
          const opt = page.getByRole('option', { name: /sales/i }).first();
          if (await opt.count()) await opt.click(); else await el.fill('Sales');
        } else {
          await el.fill(v);
        }
        await el.press('Tab').catch(() => {});
        await page.waitForTimeout(800);
      }
    } catch (e) { console.log('   fill err', info.label, e.message.split('\n')[0]); }
  }
}

for (const p of PORTALS) {
  for (const [caseName, value] of Object.entries(p.cases)) {
    const out = `${ROOT}/${p.st}`;
    fs.mkdirSync(out, { recursive: true });
    const save = (n, t) => fs.writeFileSync(`${out}/${n}`, typeof t === 'string' ? t.slice(0, 3_000_000) : JSON.stringify(t, null, 2));
    const browser = await pw.chromium.launch({ headless: true });
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    const xhr = [];
    page.on('request', (r) => { if (['xhr', 'fetch', 'document'].includes(r.resourceType())) xhr.push({ m: r.method(), url: r.url().slice(0, 250), post: (r.postData() || '').slice(0, 2500) }); });
    page.on('response', async (r) => {
      if (/EventOccurred|Recalc|Search|Verif/i.test(r.url()) && r.request().method() === 'POST') {
        try { xhr.push({ resp: r.url().slice(0, 200), status: r.status(), body: (await r.text()).slice(0, 4000) }); } catch {}
      }
    });
    try {
      await page.goto(p.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      if (p.link) {
        await page.getByText(p.link, { exact: true }).first().click({ timeout: 15000 });
        await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(1500);
      }
      for (let step = 1; step <= 4; step++) {
        await fillVisible(page, caseName === 'name' ? '' : value, caseName === 'name' ? value : '');
        const before = await snapshot(page);
        save(`${caseName}-step${step}-before.json`, before);
        const btn = before.buttons.find((b) => BUTTON_RE.test(b.text));
        console.log(p.st, caseName, 'step', step, 'button', btn && btn.text, 'captcha', before.captcha);
        if (!btn) break;
        const loc = btn.id ? page.locator(`[id="${btn.id}"]`) : page.getByText(btn.text, { exact: true }).first();
        await loc.click({ timeout: 15000 }).catch((e) => console.log('   click err', e.message.split('\n')[0]));
        await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
        await page.waitForTimeout(2500);
        const after = await snapshot(page);
        save(`${caseName}-step${step}-after.json`, after);
        save(`${caseName}-step${step}-after.html`, await page.content());
        await page.screenshot({ path: `${out}/${caseName}-step${step}.png`, fullPage: true }).catch(() => {});
        if (after.tables.length || /not found|no record|invalid|not valid|is valid|active|inactive|revoked|no results|does not exist|could not be found/i.test(after.text)) {
          console.log(p.st, caseName, 'result-ish text:', after.text.replace(/\s+/g, ' ').slice(0, 300));
        }
      }
    } catch (e) {
      console.log(p.st, caseName, 'error', e.message.split('\n')[0]);
    }
    save(`${caseName}-xhr.json`, xhr);
    await browser.close();
  }
}
console.log('done');
