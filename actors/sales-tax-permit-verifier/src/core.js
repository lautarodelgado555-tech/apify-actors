// Pure helpers: input parsing, permit number normalization, result classification and field mapping.
// No network here, so everything is unit-tested in test/core.test.js.

export const STATE_NAMES = {
    AR: 'Arkansas', CA: 'California', HI: 'Hawaii', ID: 'Idaho', MS: 'Mississippi',
    NC: 'North Carolina', ND: 'North Dakota', NV: 'Nevada', TX: 'Texas',
};
export const SUPPORTED = Object.keys(STATE_NAMES);
const NAME_TO_CODE = Object.fromEntries(Object.entries(STATE_NAMES).map(([c, n]) => [n.toUpperCase(), c]));

/** "CA", "ca", "California" -> "CA"; anything else is returned upper-cased (it may be a valid but unsupported state). */
export function stateCode(s) {
    const t = String(s || '').trim().toUpperCase().replace(/\./g, '');
    if (NAME_TO_CODE[t]) return NAME_TO_CODE[t];
    return t;
}

/**
 * One input line -> { state, permitNumber, businessName }.
 * Accepts "CA 123456789", "CA: 123-456789", "California,123456789", and an optional "| Business name" suffix,
 * or an object { state, permitNumber | number | id, businessName | name }.
 */
export function parseEntry(entry) {
    if (entry && typeof entry === 'object') {
        return {
            state: stateCode(entry.state),
            permitNumber: String(entry.permitNumber ?? entry.number ?? entry.id ?? '').trim(),
            businessName: String(entry.businessName ?? entry.name ?? '').trim() || null,
        };
    }
    const raw = String(entry || '').trim();
    const [main, ...nameParts] = raw.split('|');
    const businessName = nameParts.join('|').trim() || null;
    const up = main.trim().toUpperCase();
    const full = Object.keys(NAME_TO_CODE).sort((a, b) => b.length - a.length).find((n) => up.startsWith(n) && /^[\s:,;]/.test(up.slice(n.length)));
    if (full) return { state: NAME_TO_CODE[full], permitNumber: main.trim().slice(full.length).replace(/^[\s:,;]+/, '').trim(), businessName };
    const m = main.trim().match(/^([A-Za-z][A-Za-z.]{0,4})\s*[:,;\s]\s*(.+)$/);
    if (!m) return { state: '', permitNumber: main.trim(), businessName };
    return { state: stateCode(m[1]), permitNumber: m[2].trim(), businessName };
}

const digits = (s) => String(s || '').replace(/\D/g, '');

/**
 * Normalize a permit number to what each state's form expects. Returns { value } or { error } with a human reason.
 * Formats come from each state's own form hints.
 */
export function normalizePermit(state, permitNumber) {
    const raw = String(permitNumber || '').trim();
    const d = digits(raw);
    if (!raw) return { error: 'Permit number is empty.' };
    switch (state) {
        case 'TX': // 11-digit Texas taxpayer number (starts with 1 or 3)
            return d.length === 11 ? { value: d } : { error: 'Texas needs the 11-digit taxpayer number shown on the sales tax permit.' };
        case 'CA': // CDTFA: "Do not use letters or dashes"
            return d.length >= 8 && d.length <= 10 ? { value: d } : { error: "California seller's permit numbers have 8 to 10 digits." };
        case 'ID':
            return d.length >= 6 && d.length <= 9 ? { value: d.padStart(9, '0') } : { error: 'Idaho sales tax permit numbers have up to 9 digits.' };
        case 'ND': { // 5-6 digits without the 00/55/66/88 suffix, or a 9-char Streamlined ID (S00012345)
            if (/^S\d{8}$/i.test(raw.replace(/\s/g, ''))) return { value: raw.replace(/\s/g, '').toUpperCase() };
            let v = d;
            if (v.length >= 7 && v.length <= 8 && /(00|55|66|88)$/.test(v)) v = v.slice(0, -2);
            return v.length >= 5 && v.length <= 6 ? { value: v } : { error: 'North Dakota permit numbers have 5 or 6 digits (without the 00/55/66/88 suffix).' };
        }
        case 'NV': // Location ID: ##########-### or #############
            return d.length === 13 ? { value: `${d.slice(0, 10)}-${d.slice(10)}` } : { error: 'Nevada needs the 13-digit location ID from the top right corner of the permit (##########-###).' };
        case 'MS':
            return d.length >= 7 && d.length <= 12 ? { value: d } : { error: 'Mississippi permit IDs have 7 to 12 digits.' };
        case 'AR': // Sales & Use permit '00000000-000' or '000000-00-000'; Streamlined IDs start with S
            if (/^S\d{8}$/i.test(raw.replace(/\s/g, ''))) return { value: raw.replace(/\s/g, '').toUpperCase(), sst: true };
            return d.length >= 8 && d.length <= 11 ? { value: d } : { error: 'Arkansas sales & use permit numbers have 8 to 11 digits.' };
        case 'NC':
            return d.length >= 6 && d.length <= 12 ? { value: d } : { error: 'North Carolina account IDs have 6 to 12 digits.' };
        case 'HI': { // GE-###-###-####-## (new) or W########-## (old)
            const t = raw.toUpperCase().replace(/\s/g, '');
            return /^(GE-?\d{3}-?\d{3}-?\d{4}-?\d{2}|W-?\d{8}-?\d{2})$/.test(t) ? { value: t } : { error: 'Hawaii needs the GE-###-###-####-## account ID (or the old W########-## ID).' };
        }
        default:
            return { value: raw };
    }
}

const NOT_FOUND = [
    /not a valid [^.]*permit/i, /permit is invalid/i, /\bis invalid\b/i, /invalid (permit|document|exemption|account)/i,
    /no (license or permit|entries|records?|results?|permit) (found|match)/i, /\bnot found\b/i, /could not be (found|located)/i,
    /does not exist/i, /no entries match/i,
];
const INACTIVE = [/\binactive\b/i, /\bclosed\b/i, /\brevoked\b/i, /\bsuspend/i, /\bcancel+ed\b/i, /\bexpired\b/i, /out of business/i, /\bterminated\b/i];
const VALID = [/\bis valid\b/i, /\bvalid (permit|license|account)\b/i, /\bactive\b/i, /\bopen\b/i, /\bin good standing\b/i];

/**
 * Classify the state's answer: 'invalid' (no such permit), 'inactive', 'valid' or 'unknown'.
 * `text` is the new text the result screen added; `fields` is the label->value table it showed.
 */
export function classify(text, fields = {}) {
    const t = String(text || '');
    const status = String(fields.status || '');
    if (NOT_FOUND.some((r) => r.test(t))) return 'invalid';
    if (status) {
        if (INACTIVE.some((r) => r.test(status))) return 'inactive';
        if (VALID.some((r) => r.test(status))) return 'valid';
    }
    if (fields.endDate && Date.parse(fields.endDate) && Date.parse(fields.endDate) < Date.now()) return 'inactive';
    if (INACTIVE.some((r) => r.test(t)) && !VALID.some((r) => r.test(t))) return 'inactive';
    if (VALID.some((r) => r.test(t)) || fields.businessName) return 'valid';
    return 'unknown';
}

/** Map the label/value pairs a portal shows to our field names. Unmapped labels stay in `details`. */
export function mapFields(pairs) {
    const out = {};
    const details = {};
    const rules = [
        [/^(owner|legal|business|taxpayer|entity|account|company)\s*name|^name$/i, 'businessName'],
        [/\bdba\b|doing business|trade name/i, 'dbaName'],
        [/^(business |mailing |location )?address|street/i, 'address'],
        [/^city$/i, 'city'],
        [/^state$/i, 'stateCode'],
        [/zip|postal/i, 'zip'],
        [/start|effective|issue|registration date|begin|opened/i, 'startDate'],
        [/end date|expir|close|out of business|inactive date/i, 'endDate'],
        [/status/i, 'status'],
        [/permit type|account type|license type|document id type/i, 'permitType'],
    ];
    for (const [k, v] of Object.entries(pairs || {})) {
        const label = k.replace(/\s+/g, ' ').replace(/[:*]+$/, '').trim();
        const value = String(v ?? '').replace(/\s+/g, ' ').trim();
        if (!label || !value) continue;
        const rule = rules.find(([re]) => re.test(label));
        if (rule && out[rule[1]] === undefined) out[rule[1]] = value;
        else details[label] = value;
    }
    if (Object.keys(details).length) out.details = details;
    return out;
}

/** Lines that appear in `after` but not in `before`: the part of the page the search added. */
export function newLines(before, after) {
    const seen = new Set(String(before || '').split('\n').map((l) => l.trim()).filter(Boolean));
    return String(after || '').split('\n').map((l) => l.trim()).filter((l) => l && !seen.has(l)).join('\n');
}

/** Loose business-name comparison: ignores case, punctuation and common suffixes. */
export function sameBusiness(a, b) {
    const n = (s) => String(s || '').toUpperCase().replace(/&/g, ' AND ').replace(/[^A-Z0-9 ]/g, ' ')
        .replace(/\b(INC|INCORPORATED|LLC|L L C|LTD|LIMITED|CORP|CORPORATION|CO|COMPANY|LP|LLP|PLLC|PC|THE|DBA)\b/g, ' ')
        .replace(/\s+/g, ' ').trim();
    const x = n(a); const y = n(b);
    if (!x || !y) return null;
    return x === y || x.includes(y) || y.includes(x);
}

/** Final record for one verification. */
export function buildRecord({ input, normalized, outcome, source, sourceUrl, now = new Date() }) {
    const fields = outcome.fields || {};
    const result = outcome.result;
    const rec = {
        state: input.state,
        stateName: STATE_NAMES[input.state] || null,
        permitNumber: input.permitNumber,
        normalizedNumber: normalized ?? null,
        result,
        isValid: result === 'valid' ? true : (result === 'invalid' || result === 'inactive') ? false : null,
        businessName: fields.businessName ?? null,
        dbaName: fields.dbaName ?? null,
        address: [fields.address, fields.city, fields.stateCode, fields.zip].filter(Boolean).join(', ') || null,
        permitStatus: fields.status ?? null,
        startDate: fields.startDate ?? null,
        endDate: fields.endDate ?? null,
        permitType: fields.permitType ?? null,
        businessNameGiven: input.businessName,
        businessNameMatches: input.businessName && fields.businessName
            ? sameBusiness(input.businessName, fields.businessName) || sameBusiness(input.businessName, fields.dbaName)
            : null,
        stateMessage: outcome.message ? String(outcome.message).slice(0, 600) : null,
        details: fields.details || null,
        note: outcome.note || null,
        source,
        sourceUrl,
        checkedAt: now.toISOString(),
    };
    return rec;
}

/** Results the user pays for: the state gave a definite answer. */
export const BILLABLE = new Set(['valid', 'invalid', 'inactive']);
