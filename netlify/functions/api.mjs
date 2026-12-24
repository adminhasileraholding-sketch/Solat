import { getStore } from "@netlify/blobs";
import { randomBytes, createHash } from "node:crypto";

export const config = { path: "/api/*" };
const DAY = 86400000;
const sha = t => createHash("sha256").update(t).digest("hex");
const reply = (data, status = 200, cookie) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store", ...(cookie && { "set-cookie": cookie }) }
});
const cookie = (v, age) => `sesi=${v}; Path=/; HttpOnly; Secure; SameSite=Strict${age === undefined ? "" : "; Max-Age=" + age}`;
function phone(v) {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("0")) d = "6" + d; else if (d.startsWith("1")) d = "60" + d;
  return /^60\d{8,10}$/.test(d) ? d : null;
}

export default async req => {
  const db = getStore({ name: "waktu-solat", consistency: "strong" });
  const action = new URL(req.url).pathname.split("/").pop();
  const token = /(?:^|; )sesi=([a-f0-9]{64})/.exec(req.headers.get("cookie") || "")?.[1];

  if (action === "times") {
    const zone = new URL(req.url).searchParams.get("zone");
    if (!/^SBH0[1-9]$/.test(zone || "")) return reply({ error: "Zon tidak sah" }, 400);
    try {
      const r = await fetch("https://www.e-solat.gov.my/index.php?r=esolatApi/takwimsolat&period=today&zone=" + zone, { signal: AbortSignal.timeout(8000) });
      const t = (await r.json()).prayerTime?.[0];
      if (!t) throw new Error();
      return reply(t);
    } catch {
      return reply({ error: "Waktu solat tidak tersedia" }, 502);
    }
  }
  if (action === "me") {
    const s = token && await db.get("s/" + sha(token), { type: "json" });
    return s && s.exp > Date.now() ? reply({ phone: s.phone }) : reply({ error: "Belum log masuk" }, 401);
  }
  if (req.method !== "POST" || !req.headers.get("content-type")?.includes("application/json"))
    return reply({ error: "Permintaan tidak sah" }, 400);
  if (action === "logout") {
    if (token) await db.delete("s/" + sha(token));
    return reply({ ok: true }, 200, cookie("", 0));
  }

  const body = await req.json().catch(() => null);
  const no = phone(body?.phone);
  if (action !== "login") return reply({ error: "Tidak dijumpai" }, 404);
  if (!no) return reply({ error: "Nombor telefon tidak sah." }, 400);
  await db.setJSON("u/" + no, { since: Date.now() }, { onlyIfNew: true });

  const t = randomBytes(32).toString("hex");
  await db.setJSON("s/" + sha(t), { phone: no, exp: Date.now() + 30 * DAY });
  return reply({ phone: no }, 200, cookie(t, 30 * 86400));
};
