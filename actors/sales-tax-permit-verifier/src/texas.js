// Texas: the Comptroller publishes every sales tax permit on the Texas Open Data Portal (Socrata), refreshed daily.
//  - jrea-zgmq "Active Sales Tax Permit Holders": one row per active outlet.
//  - 3kx8-uryv "All Permitted Sales Tax Locations": every outlet active in the last four years, with an out-of-business date.
// No browser and no API key needed.

export const TX_SOURCE = 'Texas Comptroller of Public Accounts, Active Sales Tax Permit Holders (data.texas.gov)';
export const TX_URL = 'https://comptroller.texas.gov/taxes/sales/taxpayer-search.php';
const ACTIVE = 'https://data.texas.gov/resource/jrea-zgmq.json';
const ALL = 'https://data.texas.gov/resource/3kx8-uryv.json';

const day = (s) => (s ? String(s).slice(0, 10) : null);

/** Pure: turn the two datasets' rows for one taxpayer number into { result, fields, message, note }. */
export function texasOutcome(activeRows, allRows) {
    if (activeRows.length) {
        const r = activeRows[0];
        const issued = activeRows.map((x) => day(x.outlet_permit_issue_date)).filter(Boolean).sort();
        return {
            result: 'valid',
            message: `Active Texas sales tax permit: ${activeRows.length} active outlet(s).`,
            fields: {
                businessName: r.taxpayer_name,
                dbaName: r.outlet_name && r.outlet_name !== r.taxpayer_name ? r.outlet_name : undefined,
                address: r.taxpayer_address, city: r.taxpayer_city, stateCode: r.taxpayer_state, zip: r.taxpayer_zip_code,
                status: 'Active',
                startDate: issued[0] || null,
                details: {
                    activeOutlets: activeRows.length,
                    outlets: activeRows.slice(0, 25).map((x) => ({
                        number: x.outlet_number, name: x.outlet_name,
                        address: [x.outlet_address, x.outlet_city, x.outlet_state, x.outlet_zip_code].filter(Boolean).join(', '),
                        naics: x.outlet_naics_code, permitIssued: day(x.outlet_permit_issue_date),
                    })),
                },
            },
        };
    }
    if (allRows.length) {
        const r = allRows[0];
        const open = allRows.filter((x) => !x.out_of_business_date);
        const closed = allRows.map((x) => day(x.out_of_business_date)).filter(Boolean).sort();
        const fields = {
            businessName: r.tp_name, address: r.tp_address, city: r.tp_city, stateCode: r.tp_state, zip: r.tp_zip,
            details: { locations: allRows.length, openLocations: open.length },
        };
        if (open.length) {
            // Listed without an out-of-business date but not yet in the daily active list: most likely brand new.
            return { result: 'valid', fields: { ...fields, status: 'Active (not yet in the daily active list)' },
                message: 'Texas permit found with open locations.', note: 'Found in the all-locations register but not yet in the daily active list; confirm on the Comptroller site if it matters.' };
        }
        return { result: 'inactive', fields: { ...fields, status: 'Inactive', endDate: closed[closed.length - 1] || null },
            message: `Texas permit inactive: all ${allRows.length} location(s) are out of business.` };
    }
    return { result: 'invalid', fields: {}, message: 'No Texas sales tax permit with this taxpayer number in the Comptroller registers.' };
}

async function get(url, params, fetchImpl) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    for (let attempt = 1; attempt <= 3; attempt++) {
        const res = await fetchImpl(u, { headers: { accept: 'application/json' } });
        if (res.ok) return res.json();
        if (attempt === 3 || res.status < 500) throw new Error(`Texas open data answered HTTP ${res.status}`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
    return [];
}

export async function verifyTexas(taxpayerNumber, fetchImpl = fetch) {
    const active = await get(ACTIVE, { taxpayer_number: taxpayerNumber, $limit: '200' }, fetchImpl);
    const all = active.length ? [] : await get(ALL, { tp_number: taxpayerNumber, $limit: '200' }, fetchImpl);
    return texasOutcome(active, all);
}
