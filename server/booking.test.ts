import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bolo-ai-booking-'));
const sandboxDbPath = path.join(sandboxDir, 'verivoice-db.json');
const previousDbPath = process.env.BOLO_DB_PATH;
process.env.BOLO_DB_PATH = sandboxDbPath;

const { getDb, reloadDb, resetDbToSeed } = await import('./db.ts');
const { executeMcpTool } = await import('./mcp.ts');

const slotDate = '2026-12-06';
const slotTime = '06:00 PM';
const conflictMessage =
  'Already Booked. This time slot is no longer available. Please select another slot.';

function context(ownerEmail: string) {
  return {
    callId: `test-${ownerEmail}`,
    ownerEmail,
    verifiedPatientName: ownerEmail.split('@')[0],
    isTestSandbox: true,
  };
}

function customBooking(ownerEmail: string, time = slotTime, provider = 'Mentor Rohan') {
  return executeMcpTool(
    'book_custom_appointment',
    {
      titleOrProvider: provider,
      date: slotDate,
      time,
      patientName: ownerEmail.split('@')[0],
      service: 'Project review meeting',
    },
    context(ownerEmail),
  );
}

function runChildBooking(ownerEmail: string): Promise<{ trace: { status: string }; response: Record<string, unknown> }> {
  const mcpUrl = pathToFileURL(path.resolve('server', 'mcp.ts')).href;
  const childScript = `
    const { executeMcpTool } = await import(${JSON.stringify(mcpUrl)});
    const result = await executeMcpTool('book_custom_appointment', {
      titleOrProvider: 'Mentor Rohan',
      date: ${JSON.stringify(slotDate)},
      time: ${JSON.stringify(slotTime)},
      patientName: ${JSON.stringify(ownerEmail.split('@')[0])},
      service: 'Project review meeting'
    }, {
      callId: ${JSON.stringify(`parallel-${ownerEmail}`)},
      ownerEmail: ${JSON.stringify(ownerEmail)},
      isTestSandbox: true
    });
    process.stdout.write(JSON.stringify(result));
  `;

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', childScript],
      {
        cwd: process.cwd(),
        env: { ...process.env, BOLO_DB_PATH: sandboxDbPath },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`Booking worker exited with ${code}: ${stderr}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout) as { trace: { status: string }; response: Record<string, unknown> });
      } catch (error) {
        reject(new Error(`Booking worker returned invalid output: ${String(error)} ${stderr}`));
      }
    });
  });
}

after(() => {
  if (previousDbPath === undefined) delete process.env.BOLO_DB_PATH;
  else process.env.BOLO_DB_PATH = previousDbPath;
  fs.rmSync(sandboxDir, { recursive: true, force: true });
});

test('the first user can book an available custom slot', async () => {
  resetDbToSeed();

  const result = await customBooking('aarav@example.test');

  assert.equal(result.response.ok, true);
  assert.equal(getDb().appointments.filter((appointment) => appointment.date === slotDate && appointment.time === slotTime).length, 1);
});

test('a different user gets the exact Already Booked message for the same provider and time', async () => {
  resetDbToSeed();
  const first = await customBooking('aarav@example.test');

  const result = await customBooking('priya@example.test', '6:00 pm', 'Rohan Kulkarni');

  assert.equal(result.trace.status, 'conflict');
  assert.equal(result.response.ok, false);
  assert.equal(result.response.error, 'SLOT_JUST_TAKEN_CONFLICT');
  assert.equal(result.response.message, conflictMessage);
  assert.equal(getDb().appointments.filter((appointment) => appointment.date === slotDate && appointment.time === slotTime).length, 1);
  assert.deepEqual(
    getDb().appointments.find((appointment) => appointment.confirmationCode === first.response.confirmationCode),
    first.response.appointment,
  );
});

test('custom bookings cannot bypass an existing scheduled slot', async () => {
  resetDbToSeed();
  const first = await executeMcpTool(
    'book_appointment',
    {
      slotId: 'slot-dec6-1100',
      patientName: 'Aarav Mehta',
      patientPhone: '9820778899',
      service: 'Mentorship',
    },
    context('aarav.mehta@verivoice.demo'),
  );
  assert.equal(first.response.ok, true);

  const second = await executeMcpTool(
    'book_custom_appointment',
    {
      titleOrProvider: 'Mentor Rohan',
      date: slotDate,
      time: '11:00 AM',
      patientName: 'Priya Patil',
      service: 'Mentorship',
    },
    context('priya.patil@verivoice.demo'),
  );

  assert.equal(second.trace.status, 'conflict');
  assert.equal(second.response.message, conflictMessage);
});

test('a custom booking reserves its matching listed slot', async () => {
  resetDbToSeed();
  const first = await customBooking('aarav@example.test', '11:00 AM');
  assert.equal(first.response.ok, true);

  const availability = await executeMcpTool(
    'check_availability',
    { date: slotDate, doctorQuery: 'Rohan' },
    context('priya@example.test'),
  );
  const availableSlots = availability.response.slots as Array<{ id: string }>;
  assert.equal(availableSlots.some((slot) => slot.id === 'slot-dec6-1100'), false);

  const second = await executeMcpTool(
    'book_appointment',
    {
      slotId: 'slot-dec6-1100',
      patientName: 'Priya Patil',
      patientPhone: '9820445566',
      service: 'Mentorship',
    },
    context('priya.patil@verivoice.demo'),
  );
  assert.equal(second.response.message, conflictMessage);
});

test('different available times for the same mentor remain bookable', async () => {
  resetDbToSeed();

  const first = await customBooking('aarav@example.test', '06:00 PM');
  const second = await customBooking('priya@example.test', '07:00 PM', 'Rohan Kulkarni');

  assert.equal(first.response.ok, true);
  assert.equal(second.response.ok, true);
  assert.equal(getDb().appointments.filter((appointment) => appointment.date === slotDate).length, 2);
});

test('simultaneous booking requests across processes create only one booking', async () => {
  resetDbToSeed();

  const results = await Promise.all([
    runChildBooking('aarav@example.test'),
    runChildBooking('priya@example.test'),
  ]);
  const successes = results.filter((result) => result.response.ok === true);
  const conflicts = results.filter(
    (result) => result.trace.status === 'conflict' && result.response.message === conflictMessage,
  );
  const refreshedDb = reloadDb();
  const matchingBookings = refreshedDb.appointments.filter(
    (appointment) =>
      appointment.status !== 'cancelled' &&
      appointment.date === slotDate &&
      appointment.time === slotTime &&
      appointment.doctorId === 'doc-rohan',
  );

  assert.equal(successes.length, 1);
  assert.equal(conflicts.length, 1);
  assert.equal(matchingBookings.length, 1);
});
