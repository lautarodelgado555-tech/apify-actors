import { Actor, log } from 'apify';
import { chromium } from 'playwright';
import { BILLABLE, STATE_NAMES, SUPPORTED, buildRecord, normalizePermit, parseEntry } from './core.js';
import { PORTALS } from './portals.js';
import { TX_SOURCE, TX_URL, verifyTexas } from './texas.js';

await Actor.init();

const input = (await Actor.getInput()) || {};
const FREE_PLAN_CAP = 10;
const freeCap = process.env.APIFY_IS_AT_HOME === '1' && process.env.APIFY_USER_IS_PAYING !== '1' ? FREE_PLAN_CAP : Infinity;
const isPayPerEvent = Actor.getChargingManager?.().getPricingInfo?.().isPayPerEvent ?? false;
const DEBUG = process.env.ACTOR_DEBUG === '1';

const entries = [...(input.permits || []), ...(input.verifications || [])].map(parseEntry).filter((e) => e.state || e.permitNumber);
if (!entries.length) {
    await Actor.fail('Add at least one permit to verify, e.g. "CA 123456789" or "HI GE-116-386-4064-01 | Walmart Inc".');
}
if (Number.isFinite(freeCap)) log.info(`Free plan: up to ${FREE_PLAN_CAP} verifications per run. Upgrade to verify more.`);

const state = (await Actor.getValue('STATE')) || { done: 0, charged: 0, stopped: false };
Actor.on('persistState', () => Actor.setValue('STATE', state));
const counts = {};

async function emit(rec) {
    counts[rec.result] = (counts[rec.result] || 0) + 1;
    if (BILLABLE.has(rec.result)) {
        if (state.charged >= freeCap) { state.stopped = true; return false; }
        if (isPayPerEvent) {
            const { eventChargeLimitReached, chargedCount } = await Actor.charge({ eventName: 'verification' });
            if (chargedCount === 0) {
                state.stopped = true;
                log.warning('Reached the maximum charge for this run. Raise the limit to verify more permits.');
                return false;
            }
            if (eventChargeLimitReached) state.stopped = true;
        }
        state.charged += 1;
    }
    await Actor.pushData(rec);
    return true;
}

let browser = null;
async function newPage() {
    if (!browser) browser = await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
    return ctx.newPage();
}

async function verifyOne(entry, idx) {
    const st = entry.state;
    if (!STATE_NAMES[st]) {
        return buildRecord({ input: entry, normalized: null, source: null, sourceUrl: null,
            outcome: { result: 'unsupported_state', note: `State "${st || '?'}" is not covered yet. Covered: ${SUPPORTED.join(', ')}.` } });
    }
    const norm = normalizePermit(st, entry.permitNumber);
    const portal = PORTALS[st];
    const source = st === 'TX' ? TX_SOURCE : portal.source;
    const sourceUrl = st === 'TX' ? TX_URL : portal.url;
    if (norm.error) return buildRecord({ input: entry, normalized: null, source, sourceUrl, outcome: { result: 'invalid_input', note: norm.error } });
    if (portal?.needsName && !entry.businessName) {
        return buildRecord({ input: entry, normalized: norm.value, source, sourceUrl,
            outcome: { result: 'invalid_input', note: `${STATE_NAMES[st]} only searches by business name: add it after a "|", e.g. "${st} ${entry.permitNumber} | Business name".` } });
    }
    let lastError;
    for (let attempt = 1; attempt <= 2; attempt++) {
        let page;
        try {
            let outcome;
            if (st === 'TX') outcome = await verifyTexas(norm.value);
            else {
                page = await newPage();
                outcome = await portal.run(page, { ...norm, businessName: entry.businessName });
                if (outcome.result === 'unknown' || DEBUG) {
                    await Actor.setValue(`DEBUG-${st}-${idx}-${attempt}.html`, await page.content(), { contentType: 'text/html' });
                }
            }
            if (outcome.result === 'unknown' && attempt === 1) { lastError = new Error(`Unclear answer from ${STATE_NAMES[st]}: ${outcome.message}`); continue; }
            if (outcome.result === 'unknown') outcome = { ...outcome, result: 'error', note: 'The state portal answered, but not in a way this Actor recognizes. Not charged.' };
            return buildRecord({ input: entry, normalized: norm.value, outcome, source, sourceUrl });
        } catch (e) {
            lastError = e;
            log.warning(`${st} ${entry.permitNumber}: attempt ${attempt} failed: ${e.message.split('\n')[0]}`);
            if (page && DEBUG) await Actor.setValue(`DEBUG-${st}-${idx}-${attempt}-error.html`, await page.content().catch(() => ''), { contentType: 'text/html' });
        } finally {
            if (page) await page.context().close().catch(() => {});
        }
    }
    return buildRecord({ input: entry, normalized: norm.value, source, sourceUrl,
        outcome: { result: 'error', note: `Could not get an answer from the ${STATE_NAMES[st]} portal (${lastError?.message.split('\n')[0]}). Not charged; try again later.` } });
}

for (let i = state.done; i < entries.length; i++) {
    if (state.stopped) break;
    const e = entries[i];
    const rec = await verifyOne(e, i);
    log.info(`${e.state} ${e.permitNumber}: ${rec.result}${rec.businessName ? ` (${rec.businessName})` : ''}`);
    await emit(rec);
    state.done = i + 1;
}
if (state.stopped && Number.isFinite(freeCap) && state.charged >= freeCap) {
    log.warning(`Free plan limit reached (${FREE_PLAN_CAP} verifications). ${entries.length - state.done} permit(s) were not checked.`);
}
if (browser) await browser.close();
await Actor.setValue('SUMMARY', { total: entries.length, checked: state.done, byResult: counts, charged: state.charged });
log.info(`Done: ${JSON.stringify(counts)}`);
await Actor.exit();
