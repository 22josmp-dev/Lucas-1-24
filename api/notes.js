// API de notas para "Diciembre con Lucas" (Neuma) en Vercel.
// Guarda todo en Upstash Redis (plan gratuito). Vercel crea solas las variables
// KV_REST_API_URL / KV_REST_API_TOKEN (o UPSTASH_REDIS_REST_URL / _TOKEN) al conectar la base.
const crypto = require("crypto");

const NOTES = "lucas:notes";   // hash: id -> nota (JSON)
const READS = "lucas:reads";   // hash: "dia:autor" -> "1"
const KINDS = ["obs", "idea", "preg", "pens"];
const MAX_NOTES = 5000;

// Accept any prefix Vercel's Upstash integration may use (KV_, STORAGE_, UPSTASH_REDIS_, ...).
function findEnv(suffix) {
  const keys = Object.keys(process.env).filter((k) => k.endsWith(suffix) && !k.includes("READ_ONLY"));
  const pref = ["KV" + suffix, "UPSTASH_REDIS" + suffix, "STORAGE" + suffix];
  keys.sort((a, b) => (pref.indexOf(a) + 1 || 99) - (pref.indexOf(b) + 1 || 99));
  return keys.length ? [process.env[keys[0]], keys[0].slice(0, -suffix.length)] : [undefined, ""];
}
let [URL_, prefixA] = findEnv("_REST_API_URL");
let [TOKEN] = prefixA ? [process.env[prefixA + "_REST_API_TOKEN"]] : findEnv("_REST_API_TOKEN");
if (!URL_ && process.env.UPSTASH_REDIS_REST_URL) { URL_ = process.env.UPSTASH_REDIS_REST_URL; TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN; }

async function redis(path, body) {
  const r = await fetch(URL_ + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error("redis " + r.status);
  return r.json();
}
const cmd = async (...args) => (await redis("", args)).result;

function uidOf(secret) {
  return crypto.createHash("sha256").update(String(secret), "utf8").digest().subarray(0, 12).toString("hex");
}
function pairs(arr) { const o = {}; for (let i = 0; i + 1 < (arr || []).length; i += 2) o[arr[i]] = arr[i + 1]; return o; }

async function readAll() {
  const [n, r] = await redis("/pipeline", [["HGETALL", NOTES], ["HGETALL", READS]]);
  const notes = [];
  for (const v of Object.values(pairs(n.result))) { try { notes.push(JSON.parse(v)); } catch (_) {} }
  const reads = Object.keys(pairs(r.result)).map((k) => {
    const i = k.indexOf(":"); return { day: Number(k.slice(0, i)), uid: k.slice(i + 1) };
  });
  return { ok: true, notes, reads };
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!URL_ || !TOKEN) return res.status(500).json({ ok: false, error: "nodb" });
  try {
    if (req.method === "GET") return res.status(200).json(await readAll());
    if (req.method !== "POST") return res.status(405).json({ ok: false, error: "bad" });

    let b = req.body;
    if (typeof b === "string") { try { b = JSON.parse(b); } catch (_) { b = null; } }
    if (!b || typeof b !== "object") return res.status(400).json({ ok: false, error: "bad" });
    const secret = String(b.secret || "");
    if (secret.length < 16 || secret.length > 128) return res.status(403).json({ ok: false, error: "auth" });
    const uid = uidOf(secret);
    const day = Number(b.day);
    const validDay = Number.isInteger(day) && day >= 1 && day <= 24;

    if (b.action === "add") {
      const text = String(b.text || "").trim().slice(0, 2000);
      if (!text || !validDay) return res.status(400).json({ ok: false, error: "bad" });
      if ((await cmd("HLEN", NOTES)) >= MAX_NOTES) return res.status(507).json({ ok: false, error: "full" });
      const note = {
        id: crypto.randomBytes(8).toString("hex"), day,
        kind: KINDS.includes(b.kind) ? b.kind : "obs", text,
        name: String(b.name || "").trim().slice(0, 40) || "Anónimo",
        at: Date.now(), edited: false, uid,
      };
      await cmd("HSET", NOTES, note.id, JSON.stringify(note));
    } else if (b.action === "edit" || b.action === "del") {
      const id = String(b.id || "").slice(0, 40);
      const raw = await cmd("HGET", NOTES, id);
      if (raw) {
        const note = JSON.parse(raw);
        if (note.uid !== uid) return res.status(403).json({ ok: false, error: "auth" });
        if (b.action === "del") await cmd("HDEL", NOTES, id);
        else {
          const text = String(b.text || "").trim().slice(0, 2000);
          if (!text) return res.status(400).json({ ok: false, error: "bad" });
          note.text = text; note.edited = true;
          await cmd("HSET", NOTES, id, JSON.stringify(note));
        }
      }
    } else if (b.action === "read") {
      if (!validDay) return res.status(400).json({ ok: false, error: "bad" });
      if (b.on) await cmd("HSET", READS, day + ":" + uid, "1");
      else await cmd("HDEL", READS, day + ":" + uid);
    } else {
      return res.status(400).json({ ok: false, error: "bad" });
    }
    return res.status(200).json(await readAll());
  } catch (e) {
    return res.status(502).json({ ok: false, error: "server" });
  }
};
