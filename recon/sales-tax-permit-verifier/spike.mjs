// Recon for the sales tax permit verifier: open each state's public portal, find the "verify a permit" link,
// open it and record the form (inputs, labels, buttons), the page HTML and the XHR calls it makes.
// Runs on GitHub Actions (the dev shell has no internet). Output: recon/sales-tax-permit-verifier/out/<state>/...
import fs from 'node:fs';
import pw from 'playwright';

const ROOT = 'recon/sales-tax-permit-verifier/out';
const ONLY = (process.env.STATES || '').split(',').filter(Boolean);
const PORTALS = [
  // FAST Enterprises "GenTax" portals (the /_/ ones) first: one adapter could cover all of them.
  { st: 'GA', url: 'https://gtc.dor.ga.gov/_/' },
  { st: 'ID', url: 'https://tap.tax.idaho.gov/_/' },
  { st: 'MS', url: 'https://tap.dor.ms.gov/_/' },
  { st: 'ND', url: 'https://tap.tax.nd.gov/_/' },
  { st: 'OK', url: 'https://oktap.tax.ok.gov/oktap/Web/_/' },
  { st: 'NV', url: 'https://mynvtax.nv.gov/tap/_/' },
  { st: 'WI', url: 'https://tap.revenue.wi.gov/mta/_/' },
  { st: 'AR', url: 'https://atap.arkansas.gov/_/' },
  { st: 'TN', url: 'https://tntap.tn.gov/eservices/_/' },
  { st: 'IL', url: 'https://mytax.illinois.gov/_/' },
  { st: 'ME', url: 'https://revenue.maine.gov/_/' },
  { st: 'CA', url: 'https://onlineservices.cdtfa.ca.gov/_/' },
  { st: 'CO', url: 'https://www.colorado.gov/revenueonline/_/' },
  { st: 'AL', url: 'https://myalabamataxes.alabama.gov/tap/_/' },
  { st: 'HI', url: 'https://hitax.hawaii.gov/_/' },
  { st: 'DC', url: 'https://mytax.dc.gov/_/' },
  // Other systems
  { st: 'NC', url: 'https://eservices.dor.nc.gov/salesdatabase/' },
  { st: 'KS', url: 'https://www.kdor.ks.gov/Apps/Misc/Miscellaneous/CertDefaultCheckRegNum' },
  { st: 'MD', url: 'https://mdtaxconnect.gov/rptp/portal/home/Verify_Sales_Tax_Exemption' },
  { st: 'AZ', url: 'https://www.aztaxes.gov/Home/LicenseVerification' },
  { st: 'FL', url: 'https://floridarevenue.com/taxes/taxesfees/Pages/annual_resale_certificate_sut.aspx' },
].filter((p) => !ONLY.length || ONLY.includes(p.st));

const LINK_RE = /verif|validat|look ?up|permit|license|licence|exempt|resale|certificate|sales tax id/i;

async function formOf(page) {
  return page.evaluate(() => {
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    const labelFor = (el) => {
      if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return l.innerText.trim(); }
      return (el.closest('label') || {}).innerText?.trim() || el.getAttribute('aria-label') || el.placeholder || '';
    };
    return {
      title: document.title,
      inputs: [...document.querySelectorAll('input,select,textarea')].filter(vis).map((el) => ({
        tag: el.tagName, type: el.type, id: el.id, name: el.name, label: labelFor(el),
        options: el.tagName === 'SELECT' ? [...el.options].map((o) => `${o.value}=${o.text}`).slice(0, 30) : undefined,
      })),
      buttons: [...document.querySelectorAll('button,a.Button,input[type=submit],input[type=button]')].filter(vis)
        .map((el) => ({ id: el.id, text: (el.innerText || el.value || '').trim().slice(0, 60) })),
      captcha: !!document.querySelector('iframe[src*="recaptcha"],iframe[src*="hcaptcha"],.g-recaptcha,.h-captcha,[class*="turnstile"],img[src*="aptcha"]'),
      text: document.body.innerText.slice(0, 3000),
    };
  });
}

for (const p of PORTALS) {
  const out = `${ROOT}/${p.st}`;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const save = (n, t) => fs.writeFileSync(`${out}/${n}`, typeof t === 'string' ? t.slice(0, 3_000_000) : JSON.stringify(t, null, 2));
  const browser = await pw.chromium.launch({ headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const xhr = [];
  page.on('request', (r) => {
    if (['xhr', 'fetch', 'document'].includes(r.resourceType())) xhr.push({ m: r.method(), url: r.url().slice(0, 300), post: (r.postData() || '').slice(0, 1500) });
  });
  try {
    const res = await page.goto(p.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    save('home.html', await page.content());
    const links = await page.evaluate((re) => [...document.querySelectorAll('a,button')]
      .map((a) => ({ id: a.id, text: (a.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 90), href: a.getAttribute('href') || '' }))
      .filter((a) => a.text && new RegExp(re, 'i').test(a.text)), LINK_RE.source);
    save('links.json', links);
    save('home-form.json', await formOf(page));
    console.log(p.st, 'status', res && res.status(), 'title', await page.title(), 'links', links.length);
    const pick = links.find((l) => /verif|validat/i.test(l.text) && /permit|license|licence|sales|exempt|resale|certificate|tax id|account/i.test(l.text))
      || links.find((l) => /verif|validat/i.test(l.text));
    if (pick) {
      console.log(p.st, 'click', JSON.stringify(pick));
      const loc = pick.id ? page.locator(`#${pick.id.replace(/([^\w-])/g, '\\$1')}`) : page.getByText(pick.text, { exact: true }).first();
      await loc.click({ timeout: 15000 }).catch((e) => console.log(p.st, 'click failed', e.message.split('\n')[0]));
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(2500);
      save('verify.html', await page.content());
      save('verify-form.json', await formOf(page));
      await page.screenshot({ path: `${out}/verify.png`, fullPage: true }).catch(() => {});
    } else {
      await page.screenshot({ path: `${out}/home.png`, fullPage: true }).catch(() => {});
    }
  } catch (e) {
    console.log(p.st, 'error', e.message.split('\n')[0]);
    save('error.txt', e.stack || String(e));
  }
  save('xhr.json', xhr);
  await browser.close();
}
console.log('done');
