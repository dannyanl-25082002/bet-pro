import { createHash } from "node:crypto";
import type { Server } from "node:http";
import type { Duplex } from "node:stream";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { refreshSelectedLiveEvents } from "./sportscore-live-sync";

const clients = new Set<Duplex>();
const MAX_CLIENTS = 100;
let interval: ReturnType<typeof setInterval> | null = null;
let running = false;

function frame(value: unknown): Buffer {
  const payload = Buffer.from(JSON.stringify(value));
  if (payload.length < 126) return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  if (payload.length < 65_536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126; header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([header, payload]);
}

function send(socket: Duplex, payload: unknown) {
  if (socket.destroyed || socket.writableLength > 1_000_000) {
    socket.destroy();
    clients.delete(socket);
    return;
  }
  socket.write(frame(payload));
}

async function broadcast() {
  if (running || clients.size === 0) return;
  running = true;
  try {
    await refreshSelectedLiveEvents();
    const result = await db.execute(sql`SELECT e.id, e.start_time AS "startTime", e.home_score AS "homeScore",
      e.away_score AS "awayScore", e.updated_at AS "updatedAt",
      s.name AS "sportName", l.name AS "leagueName", ht.name AS "homeTeam", at.name AS "awayTeam",
      COALESCE(json_agg(json_build_object('marketId', m.id, 'market', m.name, 'type', m.type,
        'odds', (SELECT json_agg(json_build_object('oddsId', o.id, 'label', o.label, 'value', o.value))
          FROM odds o WHERE o.market_id = m.id AND o.is_active = true AND o.value::numeric >= 1.01))
        ORDER BY m.id) FILTER (WHERE m.id IS NOT NULL), '[]'::json) AS markets
      FROM events e JOIN sports s ON s.id = e.sport_id JOIN leagues l ON l.id = e.league_id
      JOIN teams ht ON ht.id = e.home_team_id JOIN teams at ON at.id = e.away_team_id
      LEFT JOIN markets m ON m.event_id = e.id AND m.is_active = true AND m.is_locked = false
      WHERE e.status = 'live'
        AND EXISTS (SELECT 1 FROM markets pm JOIN odds po ON po.market_id = pm.id
          WHERE pm.event_id = e.id AND pm.is_active = true AND pm.is_locked = false
            AND po.is_active = true AND po.value::numeric >= 1.01)
      GROUP BY e.id, s.name, l.name, ht.name, at.name
      ORDER BY e.start_time ASC LIMIT 100`);
    const payload = { type: "live_snapshot", timestamp: new Date().toISOString(), events: result.rows };
    for (const client of clients) send(client, payload);
  } catch {
    // A provider/database hiccup must not terminate the socket service.
    for (const client of clients) send(client, { type: "live_status", status: "temporarily_unavailable" });
  } finally {
    running = false;
  }
}

function startBroadcast() {
  if (interval) return;
  void broadcast();
  interval = setInterval(() => void broadcast(), 15_000);
}

function stopBroadcastIfIdle() {
  if (clients.size !== 0 || !interval) return;
  clearInterval(interval);
  interval = null;
}

export function attachLiveSocket(server: Server) {
  server.on("upgrade", (request, socket, head) => {
    let pathname = "";
    try { pathname = new URL(request.url ?? "/", "http://localhost").pathname; } catch { return; }
    if (pathname !== "/api/ws/live") return;
    const key = request.headers["sec-websocket-key"];
    const upgrade = request.headers.upgrade?.toLowerCase();
    if (upgrade !== "websocket" || typeof key !== "string" || request.headers["sec-websocket-version"] !== "13") {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (clients.size >= MAX_CLIENTS) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write([
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "\r\n",
    ].join("\r\n"));
    clients.add(socket);
    const removeClient = () => { clients.delete(socket); stopBroadcastIfIdle(); };
    socket.on("close", removeClient);
    socket.on("error", removeClient);
    // Browser clients only subscribe. Handle close control frames; ignore application messages.
    socket.on("data", data => {
      if (data.length > 0 && (data[0] & 0x0f) === 0x8) {
        socket.end(Buffer.from([0x88, 0x00]));
        removeClient();
      }
    });
    if (head.length > 0 && (head[0] & 0x0f) === 0x8) socket.end(Buffer.from([0x88, 0x00]));
    send(socket, { type: "connected", channel: "live", refreshIntervalMs: 15_000 });
    startBroadcast();
  });
  server.on("close", () => {
    if (interval) clearInterval(interval);
    interval = null;
    for (const client of clients) client.destroy();
    clients.clear();
  });
}
