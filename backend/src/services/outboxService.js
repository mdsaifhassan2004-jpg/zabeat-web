import { randomId } from '../utils/crypto.js';

export async function enqueueOutboxEvent(db, { eventType, aggregateType, aggregateId = null, payload = {} }) {
  const id = randomId();
  await db.run(
    `INSERT INTO outbox_events (id, event_type, aggregate_type, aggregate_id, payload_json, status, attempts)
     VALUES (?, ?, ?, ?, ?, 'pending', 0)`,
    [id, eventType, aggregateType, aggregateId, JSON.stringify(payload)]
  );
  return id;
}
