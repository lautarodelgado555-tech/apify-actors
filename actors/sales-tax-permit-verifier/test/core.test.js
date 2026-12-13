import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRecord, classify, mapFields, newLines, normalizePermit, parseEntry, sameBusiness, stateCode } from '../src/core.js';
import { texasOutcome } from '../src/texas.js';

test('parseEntry reads the common line formats and objects', () => {
    assert.deepEqual(parseEntry('CA 123456789'), { state: 'CA', permitNumber: '123456789', businessName: null });
    assert.deepEqual(parseEntry('ca: 123-456789'), { state: 'CA', permitNumber: '123-456789', businessName: null });
    assert.deepEqual(parseEntry('California,123456789 | Acme Inc'), { state: 'CA', permitNumber: '123456789', businessName: 'Acme Inc' });
    assert.deepEqual(parseEntry('North Carolina 600123456'), { state: 'NC', permitNumber: '600123456', businessName: null });
    assert.deepEqual(parseEntry('HI GE-116-386-4064-01 | Walmart Inc'), { state: 'HI', permitNumber: 'GE-116-386-4064-01', businessName: 'Walmart Inc' });
    assert.deepEqual(parseEntry({ state: 'tx', number: '17515166332', name: 'Landmark' }), { state: 'TX', permitNumber: '17515166332', businessName: 'Landmark' });
    assert.equal(stateCode('n.d.'), 'ND');
});

test('normalizePermit follows each state form hints', () => {
    assert.deepEqual(normalizePermit('TX', '1-75151-66332'), { value: '17515166332' });
    assert.ok(normalizePermit('TX', '123').error);
    assert.deepEqual(normalizePermit('CA', '123-456789'), { value: '123456789' });
    assert.deepEqual(normalizePermit('ID', '236926'), { value: '000236926' });
    assert.deepEqual(normalizePermit('ND', '12345-00'), { value: '12345' });
    assert.deepEqual(normalizePermit('ND', 's00012345'), { value: 'S00012345' });
    assert.deepEqual(normalizePermit('NV', '1234567890123'), { value: '1234567890-123' });
    assert.deepEqual(normalizePermit('AR', 'S12345678'), { value: 'S12345678', sst: true });
    assert.deepEqual(normalizePermit('HI', 'ge-116-386-4064-01'), { value: 'GE-116-386-4064-01' });
    assert.ok(normalizePermit('HI', '12345').error);
    assert.ok(normalizePermit('CA', '').error);
});

test('classify recognizes each state wording seen in recon', () => {
    assert.equal(classify('This Sellers Permit is invalid.'), 'invalid'); // CA
    assert.equal(classify('Permit Number: 123456789\nThis is not a valid Sales & Use Tax permit number.'), 'invalid'); // ID
    assert.equal(classify('Results\nNo License or Permit Found'), 'invalid'); // NV
    assert.equal(classify('Invalid Permit Number'), 'invalid'); // MS
    assert.equal(classify('Result:\nDocument ID not found.'), 'invalid'); // AR
    assert.equal(classify('Permit # 123456789\nPermit not found.'), 'invalid'); // ND
    assert.equal(classify('No entries match your search criteria.'), 'invalid'); // NC
    assert.equal(classify('This Sellers Permit is valid.', { businessName: 'ACME' }), 'valid');
    assert.equal(classify('Results', { status: 'Closed' }), 'inactive');
    assert.equal(classify('Results', { status: 'Active' }), 'valid');
    assert.equal(classify('Results', { endDate: '2020-01-31', businessName: 'X' }), 'inactive');
    assert.equal(classify('Something else entirely'), 'unknown');
});

test('mapFields maps portal labels and keeps the rest in details', () => {
    const f = mapFields({ 'Owner Name': 'ACME LLC', 'DBA Name': 'ACME', Address: '1 MAIN ST', City: 'FRESNO', 'Zip Code': '93721', 'Start Date': '01/02/2019', 'Account Type': 'Sellers Permit', 'Suspension Begin': '', Foo: 'bar' });
    assert.equal(f.businessName, 'ACME LLC');
    assert.equal(f.dbaName, 'ACME');
    assert.equal(f.zip, '93721');
    assert.equal(f.startDate, '01/02/2019');
    assert.equal(f.permitType, 'Sellers Permit');
    assert.deepEqual(f.details, { Foo: 'bar' });
});

test('newLines keeps only what the search added', () => {
    assert.equal(newLines('Title\nPermit ID\nSearch', 'Title\nPermit ID\nSearch\nInvalid Permit Number'), 'Invalid Permit Number');
});

test('sameBusiness ignores case, punctuation and entity suffixes', () => {
    assert.equal(sameBusiness('Walmart Inc', 'WALMART INC.'), true);
    assert.equal(sameBusiness('Acme, LLC', 'ACME'), true);
    assert.equal(sameBusiness('Acme', 'Globex Corp'), false);
    assert.equal(sameBusiness('', 'x'), null);
});

test('texasOutcome: active, inactive and not found', () => {
    const active = [{ taxpayer_number: '17515166332', taxpayer_name: 'LANDMARK INTERIOR BUILDERS, INC.', taxpayer_address: '7820 PLAINVIEW RD', taxpayer_city: 'KRUM', taxpayer_state: 'TX', taxpayer_zip_code: '76249', outlet_number: '6', outlet_name: 'LANKMARK INTERIOR BUILDERS, INC.', outlet_permit_issue_date: '2016-08-03T00:00:00.000' }];
    const a = texasOutcome(active, []);
    assert.equal(a.result, 'valid');
    assert.equal(a.fields.businessName, 'LANDMARK INTERIOR BUILDERS, INC.');
    assert.equal(a.fields.startDate, '2016-08-03');
    const gone = texasOutcome([], [{ tp_name: 'AVERY NICOLE HUFF', out_of_business_date: '2022-05-07T00:00:00.000' }]);
    assert.equal(gone.result, 'inactive');
    assert.equal(gone.fields.endDate, '2022-05-07');
    assert.equal(texasOutcome([], []).result, 'invalid');
});

test('buildRecord sets isValid and the name check', () => {
    const rec = buildRecord({
        input: { state: 'TX', permitNumber: '17515166332', businessName: 'Landmark Interior Builders' },
        normalized: '17515166332',
        outcome: texasOutcome([{ taxpayer_name: 'LANDMARK INTERIOR BUILDERS, INC.', taxpayer_city: 'KRUM' }], []),
        source: 's', sourceUrl: 'u', now: new Date('2026-12-13T00:00:00Z'),
    });
    assert.equal(rec.isValid, true);
    assert.equal(rec.businessNameMatches, true);
    assert.equal(rec.stateName, 'Texas');
    assert.equal(rec.checkedAt, '2026-12-13T00:00:00.000Z');
});
