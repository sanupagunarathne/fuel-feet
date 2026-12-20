import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { Client } from 'pg';
import request from 'supertest';
import { createApp } from '../apps/api/src/app.js';
import { createDatabase } from '../apps/api/src/database.js';
import type { DocumentStorage } from '../apps/api/src/fleet/documents.js';

test('authenticated transactions, reports, exports and private document lifecycle on PostgreSQL', async () => {
  const ownerUrl = process.env.FUEL_FEET_TEST_DATABASE_URL;
  const runtimeUrl = process.env.FUEL_FEET_TEST_RUNTIME_URL;
  assert.ok(ownerUrl && runtimeUrl, 'Set both isolated database test URLs');
  const database = createDatabase(runtimeUrl);
  const actor = randomUUID();
  const owner = new Client({ connectionString: ownerUrl });
  await owner.connect();
  try {
    await owner.query('INSERT INTO fuel_feet.user_profiles (id, "authSubject", enabled) VALUES ($1, $2, true)', [actor, randomUUID()]);
  } finally { await owner.end(); }

  const objects = new Map<string, Buffer>();
  const storage: DocumentStorage = {
    async put(key, contents) {
      if (objects.has(key)) throw new Error('Duplicate object');
      objects.set(key, contents);
    },
    async read(key) {
      const object = objects.get(key);
      if (!object) throw new Error('Missing object');
      return new Blob([Uint8Array.from(object)]);
    },
  };
  const config = {
    webOrigin: 'http://localhost:5173', db: database.db,
    auth: {
      verify: async (token: string) => token === 'test.admin.token' ? { subject: actor, assurance: 'aal2' as const } : null,
      findAdmin: async () => ({ id: actor, role: 'ADMIN' as const }),
    }, storage, maxDocumentBytes: 1024,
  };
  const api = request(createApp(config));
  const auth = 'Bearer test.admin.token';
  const get = (path: string) => api.get('/api' + path).set('Authorization', auth);
  const post = (path: string, body: unknown, key = randomUUID()) => api.post('/api' + path)
    .set('Authorization', auth).set('Idempotency-Key', key).send(body as object);
  const put = (path: string, body: object) => api.put('/api' + path)
    .set('Authorization', auth).set('Idempotency-Key', randomUUID()).send(body);
  const patch = (path: string, body: object) => api.patch('/api' + path)
    .set('Authorization', auth).set('Idempotency-Key', randomUUID()).send(body);

  try {
    await api.get('/api/vehicles').expect(401);
    await get('/dashboard/summary?from=2026-01-01').expect(422);
    const external = randomUUID().slice(0, 8);
    const vehicleId = (await post('/vehicles', { registration: `TEST ${external}` }).expect(201)).body.id;
    const otherVehicle = (await post('/vehicles', { registration: `OTHER ${external}` }).expect(201)).body.id;
    const driver = (await post('/employees', { fullName: 'Test driver', role: 'DRIVER', defaultRateBps: 1000 }).expect(201)).body;
    const conductor = (await post('/employees', { fullName: 'Test conductor', role: 'CONDUCTOR', defaultRateBps: 500 }).expect(201)).body;
    const assignments = { startsOn: '2026-04-01', driverId: driver.id, conductorId: conductor.id };
    await api.put(`/api/vehicles/${vehicleId}/crew`).set('Authorization', auth).set('Idempotency-Key', randomUUID()).send(assignments).expect(200);
    const defaults = await get(`/trips/default-crew?vehicleId=${vehicleId}&date=2026-04-30`).expect(200);
    assert.deepEqual(defaults.body, { driverId: driver.id, conductorId: conductor.id });

    const draft = { reference: 'APR-1001', tripDate: '2026-04-30', vehicleId,
      driverId: driver.id, conductorId: conductor.id, loadedDistanceKm: '150' };
    const key = randomUUID();
    const race = await Promise.all([post('/trips', draft, key).expect(201), post('/trips', draft, key).expect(201)]);
    const tripId = race[0].body.id;
    assert.equal(race[1].body.id, tripId);
    await post('/trips', { ...draft, loadedDistanceKm: '99' }, key).expect(409);
    await post('/trips', { ...draft, reference: ' apr-1001 ' }).expect(409);
    await post('/trips', { ...draft, reference: 'OTHER-001', vehicleId: otherVehicle }).expect(201);
    await post(`/trips/${tripId}/preview`, {}).expect(422);
    const aprilRates = { effectiveMonth: '2026-04', iocTariff: '0.05', driverPerKm: '45', conductorPerKm: '40' };
    await api.put('/api/rates').send(aprilRates).expect(401);
    await put('/rates', aprilRates).expect(200);
    const initialPreview = (await post(`/trips/${tripId}/preview`, {}).expect(200)).body;
    assert.equal(initialPreview.litres, 6600);
    assert.equal(initialPreview.revenueCents, '4950000');
    assert.equal(initialPreview.entitlements[0].amountCents, '675000');
    assert.equal(initialPreview.entitlements[1].amountCents, '600000');

    await put('/rates', { ...aprilRates, iocTariff: '0.055' }).expect(200);
    await post(`/trips/${tripId}/confirm`, { version: 1, preview: initialPreview.preview }).expect(409);
    await put('/rates', aprilRates).expect(200);
    await put('/rates', { ...aprilRates, effectiveMonth: '2026-05', iocTariff: '0.06', driverPerKm: '50' }).expect(200);
    const april = await post(`/trips/${tripId}/confirm`, { version: 1, preview: initialPreview.preview }).expect(200);
    assert.equal(april.body.rateEffectiveMonth, '2026-04-01');
    await put('/rates', { ...aprilRates, iocTariff: '0.03' }).expect(409);
    await patch(`/employees/${driver.id}`, { updatedAt: driver.updatedAt,
      record: { fullName: 'Test driver with updated profile', role: 'DRIVER' } }).expect(200);
    const corrected = { ...draft, reference: 'APR-1002' };
    const correction = (await post(`/trips/${tripId}/preview`, { trip: corrected }).expect(200)).body;
    assert.equal(correction.entitlements[0].ratePerKmCents, '4500');
    await post(`/trips/${tripId}/correct`, { version: 2, reason: 'Correct invoice number', trip: corrected, preview: correction.preview }).expect(200);

    const mayDraft = (await post('/trips', { ...draft, reference: 'MAY-1001', tripDate: '2026-05-01',
      loadedDistanceKm: '100', vehicleId: otherVehicle }).expect(201)).body;
    const mayPreview = (await post(`/trips/${mayDraft.id}/preview`, {}).expect(200)).body;
    assert.equal(mayPreview.revenueCents, '3960000');
    assert.equal(mayPreview.entitlements[0].amountCents, '500000');
    await post(`/trips/${mayDraft.id}/confirm`, { version: 1, preview: mayPreview.preview }).expect(200);

    const expense = { vehicleId, tripId, expenseDate: '2026-04-30', category: 'HIGHWAY_BILLS', amount: '1000.00' };
    await post('/expenses', { ...expense, vehicleId: otherVehicle }).expect(422);
    await post('/expenses', expense).expect(201);
    const payment = { employeeId: driver.id, paidOn: '2026-05-05', earningsMonth: '2026-04', amount: '7600.00' };
    const payId = (await post('/salary-payments', payment).expect(201)).body.id;
    const balances = await get(`/salaries?month=2026-04&employeeId=${driver.id}`).expect(200);
    assert.equal(balances.body[0].balance, '0');
    assert.equal(balances.body[0].carriedOut, '85000');
    assert.equal(balances.body[0].status, 'Credit carried');
    assert.equal((await get(`/salaries?month=2026-05&employeeId=${driver.id}`).expect(200)).body[0].carriedIn, '85000');
    await post(`/salary-payments/${payId}/reverse`, { reason: 'Bank transfer reversed' }).expect(200);
    const advance = { employeeId: driver.id, paidOn: '2026-04-30', earningsMonth: '2026-04', amount: '9000.00', advance: true };
    await post('/salary-payments', { ...advance, earningsMonth: '2026-05' }).expect(422);
    const advanceId = (await post('/salary-payments', advance).expect(201)).body.id;
    const aprilSalary = (await get(`/salaries?month=2026-04&employeeId=${driver.id}`).expect(200)).body[0];
    assert.equal(aprilSalary.advance, '900000');
    assert.equal(aprilSalary.balance, '0');
    assert.equal(aprilSalary.carriedOut, '225000');
    const maySalary = (await get(`/salaries?month=2026-05&employeeId=${driver.id}`).expect(200)).body[0];
    assert.equal(maySalary.carriedIn, '225000');
    assert.equal(maySalary.balance, '275000');
    const statement = (await get(`/reports/employee-statement?month=2026-05&employeeId=${driver.id}`).expect(200)).body;
    assert.ok(statement.rows.every((row: unknown[]) => row.length === statement.columns.length));
    assert.equal(statement.rows.find((row: string[]) => row[0] === 'Advance/credit brought forward').at(-1), '225000');
    assert.equal((await get(`/dashboard/summary?month=2026-04&vehicleId=${vehicleId}`).expect(200)).body.totals.profit, '3575000');
    await post(`/salary-payments/${advanceId}/reverse`, { reason: 'Reverse duplicate receipt' }).expect(200);
    assert.equal((await get(`/salaries?month=2026-05&employeeId=${driver.id}`).expect(200)).body[0].carriedIn, '0');
    assert.equal((await get('/employees').expect(200)).body.find((row: { id: string }) => row.id === driver.id).assignedVehicles,
      `TEST ${external.toUpperCase()}`);
    const summary = (await get(`/dashboard/summary?month=2026-04&vehicleId=${vehicleId}`).expect(200)).body;
    assert.equal(summary.totals.profit, '3575000');
    const may = (await get(`/dashboard/summary?month=2026-05&vehicleId=${vehicleId}`).expect(200)).body;
    assert.equal(may.totals.revenue, '0');

    const report = `/reports/vehicle-profit?month=2026-04&vehicleId=${vehicleId}`;
    const json = (await get(report).expect(200)).body;
    assert.equal(json.rows.at(-1)[json.columns.findIndex((column: { label: string }) => column.label === 'Operating profit')], '3575000');
    const pdf = await get(report + '&format=pdf').buffer(true).parse(binaryParser).expect(200).expect('Content-Type', /application\/pdf/);
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    const workbook = new ExcelJS.Workbook();
    const xlsx = await get(report + '&format=xlsx').buffer(true).parse(binaryParser).expect(200).expect('Content-Type', /spreadsheetml/);
    await workbook.xlsx.read(Readable.from([xlsx.body]));
    assert.equal(workbook.worksheets[0]?.getCell(6, 12).value, 35750);

    const aprilTrips = (await get(`/trips?month=2026-04`).expect(200)).body as Record<string, unknown>[];
    const confirmedTrip = aprilTrips.find((row) => row.id === tripId);
    assert.equal(confirmedTrip?.driverName, 'Test driver with updated profile');
    assert.equal(confirmedTrip?.conductorName, 'Test conductor');
    assert.equal(confirmedTrip?.driverEarningsCents, '675000');
    assert.equal(confirmedTrip?.conductorEarningsCents, '600000');
    const draftTrip = aprilTrips.find((row) => row.reference === 'OTHER-001');
    assert.equal(draftTrip?.driverName, 'Test driver with updated profile');
    assert.equal(draftTrip?.driverEarningsCents, null);
    assert.equal(draftTrip?.conductorEarningsCents, null);
    const tripReport = `/reports/vehicle-trips?month=2026-04&vehicleId=${vehicleId}`;
    const history = (await get(tripReport).expect(200)).body;
    const column = (name: string) => history.columns.findIndex((entry: { label: string }) => entry.label === name);
    assert.ok(history.rows.every((row: unknown[]) => row.length === history.columns.length));
    const historyRow = history.rows.find((row: string[]) => row[0] === 'APR-1002');
    assert.equal(historyRow[column('Driver')], 'Test driver with updated profile');
    assert.equal(historyRow[column('Driver earnings')], '675000');
    assert.equal(historyRow[column('Conductor')], 'Test conductor');
    assert.equal(historyRow[column('Conductor earnings')], '600000');
    assert.deepEqual([history.rows.at(-1)[0], history.rows.at(-1)[column('Driver earnings')], history.rows.at(-1)[column('Conductor earnings')]],
      ['Total', '675000', '600000']);
    const historyPdf = await get(tripReport + '&format=pdf').buffer(true).parse(binaryParser).expect(200);
    assert.equal(historyPdf.body.subarray(0, 5).toString(), '%PDF-');
    const historyBook = new ExcelJS.Workbook();
    await historyBook.xlsx.read(Readable.from([(await get(tripReport + '&format=xlsx').buffer(true).parse(binaryParser).expect(200)).body]));
    assert.equal(historyBook.worksheets[0]?.getCell(5, column('Driver earnings') + 1).value, 6750);

    const attachmentPath = `/trips/${tripId}/attachments`;
    const upload = (data: Buffer, path = attachmentPath) => api.post('/api' + path).set('Authorization', auth)
      .set('Idempotency-Key', randomUUID()).attach('file', data, { filename: 'test.pdf', contentType: 'application/pdf' });
    const remove = (documentId: string, key = randomUUID()) => api.delete(`/api/attachments/${documentId}`)
      .set('Authorization', auth).set('Idempotency-Key', key).send({});
    await upload(Buffer.from('incorrect file')).expect(422);
    await upload(Buffer.alloc(2048)).expect(413);
    const syntheticPdf = pdf.body as Buffer;
    const smallPdf = Buffer.from('%PDF-1.4\nsynthetic attachment fixture\n%%EOF');
    assert.ok(syntheticPdf.length > smallPdf.length);
    const document = await upload(smallPdf).expect(201);
    assert.equal((await upload(smallPdf).expect(201)).body.id, document.body.id);
    assert.equal(objects.size, 1);
    await api.get(`/api/attachments/${document.body.id}/download`).expect(401);
    const fetched = await get(`/attachments/${document.body.id}/download`).buffer(true).parse(binaryParser).expect(200);
    assert.deepEqual(fetched.body, smallPdf);
    await api.delete(`/api/attachments/${document.body.id}`).expect(401);
    const removalKey = randomUUID();
    await remove(document.body.id, removalKey).expect(200);
    await remove(document.body.id, removalKey).expect(200);
    await remove(document.body.id).expect(200);
    assert.deepEqual((await get(attachmentPath).expect(200)).body, []);
    await get(`/attachments/${document.body.id}/download`).expect(404);
    assert.notEqual((await upload(smallPdf).expect(201)).body.id, document.body.id);
    assert.equal(objects.size, 2);

    const unusedTrip = { ...draft, reference: `DISCARD-${external}` };
    const discardId = (await post('/trips', unusedTrip).expect(201)).body.id;
    const discardPath = `/trips/${discardId}/discard`;
    const draftAttachments = `/trips/${discardId}/attachments`;
    const draftDoc = (await upload(smallPdf, draftAttachments).expect(201)).body.id;
    const linkedExpense = (await post('/expenses', { ...expense, tripId: discardId }).expect(201)).body.id;
    const expenseAttachments = `/expenses/${linkedExpense}/attachments`;
    const expenseDoc = (await upload(smallPdf, expenseAttachments).expect(201)).body.id;
    await remove(expenseDoc).expect(200);
    assert.deepEqual((await get(expenseAttachments).expect(200)).body, []);
    await post(discardPath, { version: 1 }).expect(409);
    await post(`/expenses/${linkedExpense}/void`, { version: 1, reason: 'Remove test expense' }).expect(200);
    await api.post('/api' + discardPath).send({ version: 1 }).expect(401);
    await post(discardPath, { version: 2 }).expect(409);
    await post(`/trips/${tripId}/discard`, { version: 3 }).expect(409);
    const discardKey = randomUUID();
    await post(discardPath, { version: 1 }, discardKey).expect(200);
    await post(discardPath, { version: 1 }, discardKey).expect(200);
    await get(`/trips/${discardId}`).expect(404);
    await get(`/attachments/${draftDoc}/download`).expect(404);
    await upload(smallPdf, draftAttachments).expect(404);
    await post('/expenses', { ...expense, tripId: discardId }).expect(422);
    const visible = (await get(`/trips?month=2026-04&vehicleId=${vehicleId}`).expect(200)).body as { id: string }[];
    assert.ok(visible.every(({ id }) => id !== discardId));
    const recent = (await get(`/dashboard/summary?month=2026-04&vehicleId=${vehicleId}`).expect(200)).body.recentTrips as { id: string }[];
    assert.ok(recent.every(({ id }) => id !== discardId));
    assert.notEqual((await post('/trips', unusedTrip).expect(201)).body.id, discardId);

    const fuel = { vehicleId, expenseDate: '2026-04-30', category: 'FUEL', fuelLitres: '80' };
    await post('/expenses', fuel).expect(422);
    await put('/fuel-prices', { effectiveDate: '2026-04-25', pricePerLitre: '300' }).expect(200);
    await put('/fuel-prices', { effectiveDate: '2026-05-01', pricePerLitre: '310' }).expect(200);
    const { body: recordedFuel } = await post('/expenses', fuel).expect(201);
    assert.equal(recordedFuel.amountCents, '2400000');
    assert.equal(recordedFuel.fuelPriceCentsPerLitre, '30000');
    await post('/expenses', fuel).expect(409);
    await post('/expenses', { ...fuel, tripId }).expect(422);
    await put('/fuel-prices', { effectiveDate: '2026-04-25', pricePerLitre: '320' }).expect(200);
    const { body: correctedFuel } = await patch(`/expenses/${recordedFuel.id}`, {
      version: 1, reason: 'Correct GPS reading', expense: { ...fuel, fuelLitres: '80.001' },
    }).expect(200);
    assert.equal(correctedFuel.amountCents, '2400030');
    assert.equal(correctedFuel.fuelPriceCentsPerLitre, '30000');
    const fuelSummary = (await get(`/dashboard/summary?month=2026-04&vehicleId=${vehicleId}`).expect(200)).body;
    assert.equal(fuelSummary.totals.revenue, '4950000');
    assert.equal(fuelSummary.totals.profit, '1174970');
    const fuelReport = (await get(report).expect(200)).body;
    assert.equal(fuelReport.rows.at(-1)[fuelReport.columns.findIndex((column: { label: string }) => column.label === 'Fuel')], '2400030');
    const { body: mayFuel } = await post('/expenses', { ...fuel, expenseDate: '2026-05-01', fuelLitres: '1.025' }).expect(201);
    assert.equal(mayFuel.amountCents, '31775');
    await post(`/expenses/${recordedFuel.id}/void`, { version: 2, reason: 'Void fuel test record' }).expect(200);

    await post(`/trips/${tripId}/void`, { version: 3, reason: 'Duplicate source trip' }).expect(200);
    const voided = ((await get(`/trips?month=2026-04`).expect(200)).body as Record<string, unknown>[]).find((row) => row.id === tripId);
    assert.equal(voided?.driverEarningsCents, null);
    assert.ok(!(await get(`/reports/vehicle-trips?month=2026-04&vehicleId=${vehicleId}`).expect(200)).body.rows
      .some((row: string[]) => row[0] === 'APR-1002'));
    const after = (await get(`/dashboard/summary?month=2026-04&vehicleId=${vehicleId}`).expect(200)).body;
    assert.equal(after.totals.profit, '-100000');
    const audit = (await get('/audit?limit=200').expect(200)).body as { entityId: string; operation: string }[];
    assert.equal(audit.filter((entry) => entry.entityId === tripId && entry.operation === 'create').length, 1);
    assert.equal(audit.filter((entry) => entry.entityId === tripId && entry.operation === 'correct').length, 1);
    assert.equal(audit.filter((entry) => entry.entityId === document.body.id && entry.operation === 'remove').length, 1);
    assert.equal(audit.filter((entry) => entry.entityId === discardId && entry.operation === 'discard').length, 1);
  } finally { await database.close(); }
});

const binaryParser: Parameters<request.Test['parse']>[0] = (response, callback) => {
  const chunks: Buffer[] = [];
  response.on('data', (chunk: Buffer) => chunks.push(chunk));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
  response.on('error', (error: Error) => callback(error, null));
};
