import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

const reference = process.argv[2]?.trim().toUpperCase();
if (!/^DL-[A-F0-9]{10}$/.test(reference ?? '')) {
  console.error('Укажите номер записи с сайта или из Telegram в формате DL-XXXXXXXXXX.');
  process.exitCode = 1;
} else if (process.env.DATABASE_URL) {
  console.error('Эта команда предназначена для локальной SQLite.');
  process.exitCode = 1;
} else {
  const file = process.env.SQLITE_PATH || join(process.env.DATA_DIR || '.data', 'dentlux.sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const visit = db
      .prepare(
        'SELECT reference, doctor_id, service_id, date, time, status FROM bookings WHERE reference = ?',
      )
      .get(reference);
    if (!visit) {
      console.error('Запись с таким номером не найдена.');
      process.exitCode = 1;
    } else {
      console.table([visit]);
      const requests = db
        .prepare(
          `SELECT r.kind, r.requested_date, r.requested_time, r.status
         FROM booking_requests r JOIN bookings b ON b.id = r.booking_id
         WHERE b.reference = ? ORDER BY r.created_at`,
        )
        .all(reference);
      if (requests.length) console.table(requests);
      else console.log('Заявок на перенос или отмену пока нет.');
    }
  } finally {
    db.close();
  }
}
