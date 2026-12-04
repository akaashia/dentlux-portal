import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  lockDoctor,
  audit,
  getSlots,
  dateSchema,
  timeSchema,
  localDate,
  HttpError,
  enqueueNotifications,
} from './booking.mjs';
import { requireRoles } from './auth.mjs';

export async function changeBooking(tx, actor, booking, input, decision = false) {
  if (booking.updated_at !== input.expectedUpdatedAt) throw new HttpError(409, 'STALE_BOOKING');
  const date = input.date || booking.date,
    time = input.time || booking.time,
    status = input.status || booking.status;
  const moved = date !== booking.date || time !== booking.time;
  if (Boolean(input.date) !== Boolean(input.time))
    throw new HttpError(400, 'DATE_AND_TIME_REQUIRED');
  if (moved && (booking.status !== 'scheduled' || status !== 'scheduled'))
    throw new HttpError(400, 'CANNOT_RESCHEDULE');
  if (moved || (booking.status === 'cancelled' && status !== 'cancelled')) {
    const availability = await getSlots(tx, booking.doctor_id, date);
    if (!availability.slots.some((s) => s.time === time && s.available))
      throw new HttpError(409, 'SLOT_UNAVAILABLE');
  }
  const now = new Date(Math.max(Date.now(), +new Date(booking.updated_at) + 1)).toISOString();
  await tx.query('UPDATE bookings SET status=$2,date=$3,time=$4,updated_at=$5 WHERE id=$1', [
    booking.id,
    status,
    date,
    time,
    now,
  ]);
  await audit(tx, actor, moved ? 'booking.rescheduled' : 'booking.status_changed', booking.id, {
    previousStatus: booking.status,
    status,
    previousDate: booking.date,
    previousTime: booking.time,
    date,
    time,
  });
  const changed = { ...booking, status, date, time, updated_at: now };
  if (moved || status !== 'scheduled')
    await tx.query(
      "UPDATE notifications SET status='cancelled' WHERE booking_id=$1 AND status IN ('pending','sending')",
      [booking.id],
    );
  if (moved || (status === 'scheduled' && booking.status !== 'scheduled'))
    await enqueueNotifications(
      tx,
      changed,
      moved ? (decision ? 'approved' : 'moved') : 'confirmation',
    );
  if (status === 'cancelled' && booking.status !== 'cancelled')
    await event(tx, changed, 'cancelled', now);
  if (!decision)
    await tx.query(
      "UPDATE booking_requests SET status='rejected',decided_at=$2 WHERE booking_id=$1 AND status='pending'",
      [booking.id, now],
    );

  return changed;
}
export function serializeBooking(b, crypto) {
  return {
    id: b.id,
    reference: b.reference,
    patientId: b.patient_id,
    doctorId: b.doctor_id,
    serviceId: b.service_id,
    date: b.date,
    time: b.time,
    name: crypto.decrypt(b.name_enc),
    phone: crypto.decrypt(b.phone_enc),
    status: b.status,
    price: b.price,
    notify: Boolean(b.notify),
    createdAt: b.created_at,
    updatedAt: b.updated_at,
  };
}
const profileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2)
      .max(100)
      .regex(/^[\p{L}\p{M} .’'-]+$/u)
      .refine((v) => v !== 'Пациент' && /\p{L}/u.test(v))
      .optional(),
    email: z.union([z.string().trim().email().max(254), z.literal('')]).optional(),
    birthDate: z
      .union([dateSchema.refine((v) => v >= '1900-01-01' && v <= localDate()), z.literal('')])
      .optional(),
    locale: z.enum(['ru', 'kk']).optional(),
  })
  .strict();
export async function getProfile(tx, crypto, id) {
  const [row] = await tx.query(
    `SELECT u.name_enc,u.phone_enc,p.email_enc,p.birth_enc,p.locale,
 i.user_id AS identity,l.user_id AS enabled FROM users u LEFT JOIN patient_profiles p ON p.user_id=u.id
 LEFT JOIN telegram_identities i ON i.user_id=u.id LEFT JOIN telegram_links l ON l.user_id=u.id
 WHERE u.id=$1 AND u.role='patient'`,
    [id],
  );
  if (!row) throw new HttpError(404, 'USER_NOT_FOUND');
  const name = crypto.decrypt(row.name_enc);
  return {
    name: name === 'Пациент' ? '' : name,
    phone: crypto.decrypt(row.phone_enc),
    email: row.email_enc ? crypto.decrypt(row.email_enc) : '',
    birthDate: row.birth_enc ? crypto.decrypt(row.birth_enc) : '',
    locale: row.locale,
    identity: !!row.identity,
    enabled: !!row.enabled,
  };
}
export async function editProfile(tx, crypto, id, input) {
  const data = profileSchema.parse(input);
  if (data.name)
    await tx.query("UPDATE users SET name_enc=$2 WHERE id=$1 AND role='patient'", [
      id,
      crypto.encrypt(data.name),
    ]);
  await tx.query(
    'INSERT INTO patient_profiles(user_id) VALUES($1) ON CONFLICT(user_id) DO NOTHING',
    [id],
  );
  for (const [key, column] of [
    ['email', 'email_enc'],
    ['birthDate', 'birth_enc'],
    ['locale', 'locale'],
  ]) {
    if (data[key] !== undefined)
      await tx.query('UPDATE patient_profiles SET ' + column + '=$2 WHERE user_id=$1', [
        id,
        key === 'locale' ? data.locale : data[key] ? crypto.encrypt(data[key]) : null,
      ]);
  }
  await audit(tx, id, 'profile.updated', id, { fields: Object.keys(data) });
  return getProfile(tx, crypto, id);
}
async function event(tx, b, kind, version) {
  if (!b.notify) return;
  await tx.query(
    `INSERT INTO notifications(id,booking_id,kind,channel,due_at)
 SELECT $1,$2,$3,'telegram',$4 FROM telegram_links WHERE user_id=$5 ON CONFLICT(booking_id,kind,channel) DO NOTHING`,
    [randomUUID(), b.id, kind + ':' + version, new Date().toISOString(), b.patient_id],
  );
}
export async function lockedVisit(tx, id, patientId) {
  const [row] = await tx.query(
    'SELECT doctor_id FROM bookings WHERE id=$1' + (patientId ? ' AND patient_id=$2' : ''),
    patientId ? [id, patientId] : [id],
  );
  if (!row) throw new HttpError(404, 'BOOKING_NOT_FOUND');
  await lockDoctor(tx, row.doctor_id);
  return (await tx.query('SELECT * FROM bookings WHERE id=$1', [id]))[0];
}
export function future(b) {
  return b.status === 'scheduled' && Date.parse(b.date + 'T' + b.time + ':00+05:00') > Date.now();
}
const requestSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('move'),
      date: dateSchema,
      time: timeSchema,
      expectedUpdatedAt: z.string(),
    })
    .strict(),
  z.object({ kind: z.literal('cancel'), expectedUpdatedAt: z.string() }).strict(),
]);
export async function requestVisit(tx, userId, id, input) {
  const data = requestSchema.parse(input),
    b = await lockedVisit(tx, id, userId);
  if (!future(b) || data.expectedUpdatedAt !== b.updated_at)
    throw new HttpError(409, 'STALE_BOOKING');
  if (
    data.kind === 'move' &&
    !(await getSlots(tx, b.doctor_id, data.date)).slots.some(
      (s) => s.available && s.time === data.time,
    )
  )
    throw new HttpError(409, 'SLOT_UNAVAILABLE');
  const [row] = await tx.query(
    `INSERT INTO booking_requests(id,booking_id,kind,requested_date,requested_time,expected_version,created_at)
 VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id,status`,
    [
      randomUUID(),
      id,
      data.kind,
      data.date || null,
      data.time || null,
      b.updated_at,
      new Date().toISOString(),
    ],
  );
  if (!row) throw new HttpError(409, 'REQUEST_PENDING');
  await audit(tx, userId, 'request.created', row.id, { bookingId: id, kind: data.kind });
  return row;
}
async function decide(tx, actor, id, decision) {
  const [ref] = await tx.query('SELECT booking_id FROM booking_requests WHERE id=$1', [id]);
  if (!ref) throw new HttpError(404, 'BOOKING_NOT_FOUND');
  const b = await lockedVisit(tx, ref.booking_id);
  const [r] = await tx.query(
    "UPDATE booking_requests SET status=$2,decided_at=$3 WHERE id=$1 AND status='pending' RETURNING *",
    [id, decision, new Date().toISOString()],
  );
  if (!r) throw new HttpError(409, 'STALE_BOOKING');
  if (decision === 'approved') {
    if (!future(b)) throw new HttpError(409, 'STALE_BOOKING');
    await changeBooking(
      tx,
      actor,
      b,
      {
        expectedUpdatedAt: r.expected_version,
        ...(r.kind === 'cancel'
          ? { status: 'cancelled' }
          : { date: r.requested_date, time: r.requested_time }),
      },
      true,
    );
  } else await event(tx, b, r.kind === 'move' ? 'moveRejected' : 'cancelRejected', id);
  await audit(tx, actor, 'request.' + decision, id, { bookingId: b.id });
  return { status: decision };
}
export async function visits(tx, id) {
  return tx.query(
    `SELECT b.*,r.kind AS request_kind,r.status AS request_status,r.requested_date,r.requested_time
 FROM bookings b LEFT JOIN booking_requests r ON r.id=(SELECT id FROM booking_requests WHERE booking_id=b.id ORDER BY created_at DESC,id DESC LIMIT 1)
 WHERE b.patient_id=$1 ORDER BY b.date,b.time`,
    [id],
  );
}
export function patientRoutes(app, db, crypto, changed, limit) {
  const patient = requireRoles('patient'),
    staff = requireRoles('receptionist');
  app.get('/api/patient/profile', patient, async (req, res) =>
    res.json(await getProfile(db, crypto, req.user.id)),
  );
  app.patch('/api/patient/profile', patient, async (req, res) => {
    res.json(await db.transaction((tx) => editProfile(tx, crypto, req.user.id, req.body)));
  });
  app.get('/api/patient/bookings', patient, async (req, res) => {
    const rows = await visits(db, req.user.id);
    res.json({
      bookings: rows.map((b) => ({
        ...serializeBooking(b, crypto),
        upcoming: future(b),
        request: b.request_kind
          ? {
              kind: b.request_kind,
              status: b.request_status,
              date: b.requested_date,
              time: b.requested_time,
            }
          : null,
      })),
    });
  });
  app.post('/api/patient/bookings/:id/requests', patient, async (req, res) => {
    limit('requests:' + req.user.id, 20);
    const row = await db.transaction((tx) =>
      requestVisit(tx, req.user.id, req.params.id, req.body),
    );
    changed();
    res.status(201).json(row);
  });
  app.get('/api/staff/requests/count', staff, async (req, res) => {
    const [row] = await db.query(
      "SELECT COUNT(*) AS count FROM booking_requests WHERE status='pending'",
    );
    res.json({ count: Number(row.count) });
  });
  app.get('/api/staff/requests', staff, async (req, res) => {
    const rows = await db.query(
      `SELECT b.*,r.id AS request_id,r.kind,r.requested_date,r.requested_time FROM booking_requests r JOIN bookings b ON b.id=r.booking_id WHERE r.status='pending' ORDER BY r.created_at`,
    );
    res.json({
      requests: rows.map((b) => ({
        id: b.request_id,
        kind: b.kind,
        date: b.requested_date,
        time: b.requested_time,
        booking: serializeBooking(b, crypto),
      })),
    });
  });
  app.post('/api/staff/requests/:id/decision', staff, async (req, res) => {
    const { decision } = z.object({ decision: z.enum(['approved', 'rejected']) }).parse(req.body);
    const result = await db.transaction((tx) => decide(tx, req.user.id, req.params.id, decision));
    changed();
    res.json(result);
  });
}
