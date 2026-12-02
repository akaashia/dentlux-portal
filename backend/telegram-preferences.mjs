import { audit, enqueueNotifications, localDate } from './booking.mjs';

export async function enableTelegram(tx, crypto, userId, chatId) {
  await tx.query(
    'INSERT INTO telegram_links(user_id,chat_id_enc) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET chat_id_enc=$2',
    [userId, crypto.encrypt(chatId)],
  );
  const bookings = await tx.query(
    "SELECT * FROM bookings WHERE patient_id=$1 AND date>=$2 AND status='scheduled' AND notify=1",
    [userId, localDate()],
  );
  for (const booking of bookings) {
    if (+new Date(booking.date + 'T' + booking.time + ':00+05:00') <= Date.now()) continue;
    await enqueueNotifications(tx, booking);
    const version = booking.updated_at || booking.created_at;
    await tx.query(
      `UPDATE notifications SET status='pending',attempts=0,last_error=NULL
       WHERE booking_id=$1 AND channel='telegram' AND status='cancelled'
       AND (kind=$2 OR (kind=$3 AND due_at>$4))`,
      [booking.id, 'confirmation:' + version, 'reminder:' + version, new Date().toISOString()],
    );
  }
  await audit(tx, userId, 'telegram.linked', userId);
}

export async function disableTelegram(tx, userId) {
  await tx.query('DELETE FROM telegram_links WHERE user_id=$1', [userId]);
  await tx.query('DELETE FROM telegram_tokens WHERE user_id=$1', [userId]);
  await tx.query(
    "UPDATE notifications SET status='cancelled' WHERE channel='telegram' AND status IN ('pending','sending') AND booking_id IN (SELECT id FROM bookings WHERE patient_id=$1)",
    [userId],
  );
  await audit(tx, userId, 'telegram.unlinked', userId);
}
