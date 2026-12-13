// Browser flows for the state portals that have no API. Most are FAST Enterprises "GenTax" taxpayer portals
// (the /_/ URLs), so the same helpers work everywhere: open the public link, fill the form by its labels, submit,
// and read what the result screen added. Mapped from recon runs in recon/sales-tax-permit-verifier.
import { classify, mapFields, newLines } from './core.js';

const NAV_TIMEOUT = 45000;

async function settle(page, ms = 1200) {
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(ms);
}

async function clickEl(loc, what = 'element') {
    if (!(await loc.count())) throw new Error(`${what} not found on the page`);
    try { await loc.click({ timeout: 12000 }); } catch { await loc.evaluate((el) => el.click(), null, { timeout: 5000 }); }
}

async function openLink(page, home, linkText) {
    await page.goto(home, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
    await settle(page, 600);
    if (linkText) {
        await clickEl(page.getByText(linkText, { exact: true }).first(), `Link "${linkText}"`);
        await settle(page);
    }
}

/**
 * The field a visible <label> points to. Playwright's getByLabel is tried first; some GenTax fields carry an
 * aria-labelledby that points nowhere (Idaho), which hides the label from it, so fall back to label[for] -> #id.
 */
async function byLabel(page, label, exact = false) {
    const loc = page.getByLabel(label, { exact }).first();
    if (await loc.count()) return loc;
    const id = await page.evaluate(({ src, flags, exact }) => {
        const re = typeof src === 'string' ? null : new RegExp(src, flags);
        const l = [...document.querySelectorAll('label[for]')].find((x) => {
            const t = x.innerText.replace(/\s+/g, ' ').trim();
            return re ? re.test(t) : (exact ? t === src : t.toLowerCase().includes(String(src).toLowerCase()));
        });
        return l ? l.getAttribute('for') : null;
    }, typeof label === 'string' ? { src: label, flags: '', exact } : { src: label.source, flags: label.flags, exact });
    if (!id) throw new Error(`Field "${label}" not found on the page`);
    return page.locator(`[id="${id}"]`);
}

async function fill(page, label, value, exact = false) {
    const loc = await byLabel(page, label, exact);
    await loc.fill(value, { timeout: 10000 }).catch((e) => { throw new Error(`Field "${label}": ${e.message.split('\n')[0]}`); });
    await loc.press('Tab').catch(() => {});
    await page.waitForTimeout(700);
}

async function select(page, label, optionRe) {
    const loc = await byLabel(page, label);
    const opts = await loc.evaluate((e) => [...(e.options || [])].map((o) => ({ v: o.value, t: o.text.trim() })), null, { timeout: 8000 })
        .catch((e) => { throw new Error(`List "${label}": ${e.message.split('\n')[0]}`); });
    const pick = opts.find((o) => optionRe.test(o.t));
    if (!pick) throw new Error(`Option ${optionRe} not offered in "${label}" (${opts.map((o) => o.t).join(' / ')})`);
    try {
        await loc.selectOption(pick.v, { timeout: 8000 });
    } catch {
        // Custom-drawn lists (FastSelect) hide the native <select>: set it directly and fire the events the page listens to.
        await loc.evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, pick.v, { timeout: 5000 });
    }
    await page.waitForTimeout(900);
}

async function combo(page, label, optionRe) {
    const loc = await byLabel(page, label);
    await loc.click();
    await page.waitForTimeout(700);
    const opt = page.getByRole('option', { name: optionRe }).first();
    if (await opt.count()) await clickEl(opt);
    else { await loc.fill('Sales Permit'); await loc.press('Tab').catch(() => {}); }
    await page.waitForTimeout(900);
}

async function press(page, nameRe, css) {
    let loc = page.getByRole('button', { name: nameRe }).or(page.getByRole('link', { name: nameRe }));
    if (css) loc = loc.or(page.locator(css));
    await clickEl(loc.first(), `Button ${nameRe}`);
    await settle(page, 1800);
}

const bodyText = (page) => page.evaluate(() => document.body.innerText);

/** Label/value pairs from two-column rows, and header-based records from wider tables. */
async function tablesOf(page) {
    return page.evaluate(() => {
        const vis = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
        const pairs = {}; const grids = [];
        for (const t of [...document.querySelectorAll('table')].filter(vis)) {
            const rows = [...t.rows].filter(vis).map((r) => [...r.cells].map((c) => c.innerText.replace(/\s+/g, ' ').trim()));
            for (const r of rows) {
                const cells = r.filter((c) => c !== '');
                if (cells.length === 2 && cells[0].length <= 45) pairs[cells[0]] = cells[1];
            }
            const hi = rows.findIndex((r) => r.filter(Boolean).length >= 3);
            if (hi >= 0 && rows.length > hi + 1) {
                const head = rows[hi];
                grids.push(rows.slice(hi + 1).filter((r) => r.filter(Boolean).length >= 2)
                    .map((r) => Object.fromEntries(head.map((h, i) => [h || `col${i}`, r[i] ?? '']))));
            }
        }
        return { pairs, grids };
    });
}

/** Shared reader: classify the text the search added, plus mapped label/value fields. */
async function readResult(page, before, overrides = {}) {
    const after = await bodyText(page);
    const added = newLines(before, after);
    const { pairs } = await tablesOf(page);
    // Some portals print the answer as "Label: value" lines (Idaho: "Legal Name: ACME CO").
    const linePairs = Object.fromEntries(added.split('\n')
        .map((l) => l.match(/^([A-Za-z][\w ()#/&.'-]{1,40}?)\s*:\s*(\S.{0,200})$/)).filter(Boolean).map((m) => [m[1], m[2]]));
    const fields = mapFields({ ...linePairs, ...pairs });
    let result = overrides.invalid?.test(added) ? 'invalid' : overrides.valid?.test(added) ? 'valid' : classify(added, fields);
    if (result === 'valid' && overrides.invalid?.test(after)) result = 'invalid';
    const message = added.split('\n').filter((l) => !/^(skip to main|support|go back|open chat|privacy|accessibility)/i.test(l)).slice(0, 8).join(' | ');
    return { result, fields, message };
}

const digitsEq = (a, b) => String(a || '').replace(/\D/g, '') === String(b || '').replace(/\D/g, '');

export const PORTALS = {
    CA: {
        source: 'California Department of Tax and Fee Administration (CDTFA), Verify a Permit, License or Account',
        url: 'https://onlineservices.cdtfa.ca.gov/_/',
        async run(page, { value }) {
            await openLink(page, this.url, 'Verify a Permit, License or Account');
            await select(page, /taxable activity type/i, /^sellers? permit$/i);
            await fill(page, /Identification Number/i, value);
            const before = await bodyText(page);
            await press(page, /^search$/i);
            return readResult(page, before, { invalid: /permit is invalid|is invalid/i, valid: /permit is valid|is valid/i });
        },
    },
    ID: {
        source: 'Idaho State Tax Commission TAP, Validate a Permit',
        url: 'https://tap.tax.idaho.gov/_/',
        async run(page, { value }) {
            await openLink(page, this.url, 'Validate a Business Permit');
            await select(page, /Permit type/i, /sales (&|and) use/i);
            await fill(page, /Permit number/i, value);
            const before = await bodyText(page);
            await press(page, /^\s*next\s*$/i, 'button.ActionButtonNext');
            return readResult(page, before, { invalid: /not a valid sales (&|and) use tax permit/i });
        },
    },
    NV: {
        source: 'Nevada Department of Taxation, My Nevada Tax, Verify a License or Permit',
        url: 'https://mynvtax.nv.gov/tap/_/',
        async run(page, { value }) {
            await openLink(page, this.url, 'Verify a License or Permit');
            await fill(page, /location ID/i, value);
            const before = await bodyText(page);
            await press(page, /^search$/i);
            return readResult(page, before, { invalid: /no license or permit found/i });
        },
    },
    MS: {
        source: 'Mississippi Department of Revenue TAP, Permit Lookup',
        url: 'https://tap.dor.ms.gov/_/',
        note: 'Mississippi confirms whether the permit number is valid but, by law, does not show the business name.',
        async run(page, { value }) {
            await openLink(page, this.url, 'Verify a Permit Number');
            await combo(page, /Permit Type/i, /sales permit/i);
            await fill(page, /Permit ID/i, value);
            const before = await bodyText(page);
            await press(page, /search permit/i);
            const r = await readResult(page, before, { invalid: /invalid permit number|not found/i });
            return { ...r, note: this.note };
        },
    },
    AR: {
        source: 'Arkansas Department of Finance and Administration ATAP, Validate Sales Tax Permit',
        url: 'https://atap.arkansas.gov/_/',
        async run(page, { value, sst }) {
            await openLink(page, this.url, 'Validate Sales Tax Permit/Certificate/Farm ID Card');
            await select(page, /Document ID Type/i, sst ? /streamline/i : /sales (&|and) use permit/i);
            await fill(page, 'Document ID', value, true);
            const before = await bodyText(page);
            await press(page, /^submit$/i);
            return readResult(page, before, { invalid: /document id not found|not found/i });
        },
    },
    ND: {
        source: 'North Dakota Office of State Tax Commissioner TAP, Sales & Use Tax Permit Inquiry',
        url: 'https://tap.tax.nd.gov/_/',
        async run(page, { value }) {
            await openLink(page, this.url, 'Sales & Use Permit Inquiry');
            await fill(page, /Permit #/i, value);
            const before = await bodyText(page);
            await press(page, /^search$/i);
            return readResult(page, before, { invalid: /permit not found/i });
        },
    },
    NC: {
        source: 'North Carolina Department of Revenue, Registry of Sales and Use Tax Numbers',
        url: 'https://eservices.dor.nc.gov/salesdatabase/',
        async run(page, { value }) {
            await page.goto(this.url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
            await settle(page, 500);
            await page.fill('#accountID', value);
            const before = await bodyText(page);
            await press(page, /^submit$/i);
            const after = await bodyText(page);
            if (/no entries match/i.test(after)) return { result: 'invalid', fields: {}, message: 'No entries match your search criteria.' };
            const { grids } = await tablesOf(page);
            const rows = grids.flat();
            const row = rows.find((r) => Object.values(r).some((v) => digitsEq(v, value))) || rows[0];
            if (!row) return readResult(page, before);
            const fields = mapFields(row);
            return { result: classify(Object.values(row).join(' '), fields), fields, message: newLines(before, after).split('\n').slice(0, 6).join(' | ') };
        },
    },
    HI: {
        source: 'Hawaii Department of Taxation, Hawaii Tax Online, Search Tax Licenses',
        url: 'https://hitax.hawaii.gov/_/',
        needsName: true,
        async run(page, { value, businessName }) {
            await openLink(page, this.url, 'Search Tax Licenses');
            await fill(page, /Taxpayer Name/i, businessName);
            await press(page, /^search$/i);
            const { grids } = await tablesOf(page);
            const rows = grids.flat().filter((r) => r['New Account ID'] !== undefined || r['Account Status'] !== undefined);
            const want = value.replace(/[^0-9]/g, '');
            const hit = rows.filter((r) => [r['New Account ID'], r['Old Account ID']].some((v) => v && String(v).replace(/[^0-9]/g, '') === want));
            if (!hit.length) {
                return { result: 'invalid', fields: {}, message: `No Hawaii tax license with this account ID under the name "${businessName}" (${rows.length} license(s) found for that name).` };
            }
            const r = hit.find((x) => /open/i.test(x['Location Status'] || '')) || hit[0];
            const [name, dba] = String(r['Taxpayer Name'] || '').split(/\s*DBA:\s*/i);
            const status = r['Account Status'] || r['Location Status'];
            const fields = {
                businessName: name.trim(), dbaName: dba ? dba.trim() : undefined, address: r.Address, status,
                startDate: r['Business Start'] || undefined, endDate: r['Business End'] || undefined, permitType: r['Account Type'],
                details: { locations: hit.length, openLocations: hit.filter((x) => /open/i.test(x['Location Status'] || '')).length },
            };
            return { result: /open/i.test(status) ? 'valid' : 'inactive', fields, message: `Hawaii ${r['Account Type'] || 'tax'} license ${r['New Account ID']}: account ${status}.` };
        },
    },
};
