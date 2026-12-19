import { randomId } from '../utils/crypto.js';

export async function notifyUser(db, providers, { userId, title, body, eventType, referenceType = null, referenceId = null }) {
  const id = randomId();
  let pushStatus = 'queued';
  try {
    const pushResult = await providers.push.send({
      userId,
      title,
      body,
      data: { eventType, referenceType, referenceId },
    });
    pushStatus = pushResult.status;
  } catch {
    pushStatus = 'failed';
  }
  await db.run(
    `INSERT INTO notifications (id, user_id, title, body, event_type, reference_type, reference_id, push_status, is_read)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [id, userId, title, body, eventType, referenceType, referenceId, pushStatus]
  );
  return { id, pushStatus };
}
