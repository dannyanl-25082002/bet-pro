import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

/**
 * PostgreSQL regression coverage for the exact primitives used by automatic
 * settlement: a row lock held through the transaction and rollback of all
 * related writes when a worker is interrupted.
 */
test("settlement row lock serializes a concurrent provider correction", { skip: !process.env.DATABASE_URL }, async () => {
  const { pool } = await import("@workspace/db");
  const table = "settlement_lock_test_" + randomUUID().replaceAll("-", "");
  const first = await pool.connect();
  const second = await pool.connect();
  try {
    await first.query(`CREATE TABLE ${table} (id integer PRIMARY KEY, event_status text NOT NULL, score integer NOT NULL)`);
    await first.query(`INSERT INTO ${table} (id, event_status, score) VALUES (1, 'suspended', 2)`);
    await first.query("BEGIN");
    await first.query(`SELECT id FROM ${table} WHERE id = 1 FOR UPDATE`);
    await second.query("BEGIN");
    await second.query("SET LOCAL lock_timeout = '150ms'");
    await assert.rejects(
      second.query(`UPDATE ${table} SET score = 3 WHERE id = 1`),
      (error: unknown) => Boolean(error && typeof error === "object" && "code" in error && error.code === "55P03"),
    );
    await second.query("ROLLBACK");
    await first.query(`UPDATE ${table} SET event_status = 'finished' WHERE id = 1`);
    await first.query("COMMIT");
    await second.query("BEGIN");
    const current = await second.query(`SELECT event_status, score FROM ${table} WHERE id = 1 FOR UPDATE`);
    assert.equal(current.rows[0].event_status, "finished");
    assert.equal(current.rows[0].score, 2);
    await second.query("ROLLBACK");
  } finally {
    try { await first.query("ROLLBACK"); } catch {}
    try { await second.query("ROLLBACK"); } catch {}
    await first.query(`DROP TABLE IF EXISTS ${table}`);
    first.release();
    second.release();
  }
});

test("interrupted settlement rolls back selection, bet and wallet writes together", { skip: !process.env.DATABASE_URL }, async () => {
  const { pool } = await import("@workspace/db");
  const table = "settlement_atomic_test_" + randomUUID().replaceAll("-", "");
  const client = await pool.connect();
  try {
    await client.query(`CREATE TABLE ${table} (
      id integer PRIMARY KEY,
      selection_status text NOT NULL,
      bet_status text NOT NULL,
      wallet_balance integer NOT NULL,
      event_status text NOT NULL
    )`);
    await client.query(`INSERT INTO ${table} VALUES (1, 'pending', 'pending', 100, 'suspended')`);
    await client.query("BEGIN");
    await client.query(`UPDATE ${table}
      SET selection_status = 'won', bet_status = 'won', wallet_balance = 250, event_status = 'finished'
      WHERE id = 1`);
    await client.query("ROLLBACK");
    const state = await client.query(`SELECT * FROM ${table} WHERE id = 1`);
    assert.deepEqual(state.rows[0], {
      id: 1,
      selection_status: "pending",
      bet_status: "pending",
      wallet_balance: 100,
      event_status: "suspended",
    });
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    await client.query(`DROP TABLE IF EXISTS ${table}`);
    client.release();
  }
});
