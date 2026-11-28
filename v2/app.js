// AGENTS chat page logic. No keys in this file. Passphrase is typed by the user and kept in memory/sessionStorage only.
const SALT = "agents-of-idan-v1", ITER = 200000, NTFY = "https://ntfy.sh";
const enc8 = new TextEncoder(), dec8 = new TextDecoder();
const b64e = (u8) => { let s = ""; u8.forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");

async function derive(pass) {
  const base = await crypto.subtle.importKey("raw", enc8.encode(pass), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc8.encode(SALT), iterations: ITER }, base, 512));
  const key = await crypto.subtle.importKey("raw", bits.slice(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]);
  const tid = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bits.slice(32)))).slice(0, 24);
  return { key, up: "aoi-up-" + tid, dn: "aoi-dn-" + tid };
}
async function enc(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc8.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64e(out);
}
async function dec(key, s) {
  const raw = b64d(s);
  return JSON.parse(dec8.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, key, raw.slice(12))));
}
if (typeof module !== "undefined") module.exports = { derive, enc, dec };

// ---------- UI (browser only) ----------
if (typeof document !== "undefined") {
  const VERSION = "v2.5";
  const showErr = (m) => { const e = document.getElementById("diag"); if (e) { e.textContent = "שגיאה: " + m; e.style.display = "block"; } };
  window.addEventListener("error", (e) => showErr(e.message || "unknown"));
  window.addEventListener("unhandledrejection", (e) => showErr((e.reason && e.reason.message) || String(e.reason)));
  let FEED = [], ROOM = "system", gotSnap = false, S = null, shown = new Set(), pending = {};
  const $ = (id) => document.getElementById(id);
  const add = (cls, text) => { const d = document.createElement("div"); d.className = "m " + cls; d.dir = "auto"; d.textContent = text; $("log").appendChild(d); $("log").scrollTop = 1e9; };
  const ROOMS = { system: "System of a Up", income: "הגשמה כספית", shachar: "Shachar" };
  function renderFeed() {
    const el = $("feed"); if (!el) return; el.innerHTML = "";
    const rows = FEED.filter((d) => (d.room || "system") === ROOM).sort((x, y) => x.ts - y.ts).slice(-40);
    if (!rows.length) { el.textContent = ROOM === "system" ? "עוד אין פעילות. כשה-Relay מריץ סבב, כל שלב יופיע כאן." : "החדר הזה עוד לא הופעל (בתכנון). חדר System of a Up הוא הראשון."; return; }
    for (const d of rows) { const r = document.createElement("div"); r.className = "f"; r.dir = "auto"; const t = new Date(d.ts * 1000).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit", second: "2-digit" }); r.textContent = t + "  " + d.from + " ← " + (d.to ? d.to + ": " : "") + d.text; el.appendChild(r); }
    el.scrollTop = 1e9;
  }
  async function poll() {
    try {
      const r = await fetch(`${NTFY}/${S.dn}/json?poll=1&since=3h`);
      const lines = (await r.text()).split("\n").filter(Boolean);
      let snap = null, total = 0, okc = 0; const feed = [];
      for (const l of lines) {
        let m; try { m = JSON.parse(l); } catch { continue; }
        if (m.event !== "message") continue;
        total++;
        let d; try { d = await dec(S.key, m.message); } catch { continue; }
        okc++;
        if (d.kind === "snap" && (!snap || d.ts > snap.ts)) snap = d;
        if (d.kind === "feed") feed.push(d);
        if (d.kind === "reply" && !shown.has(m.id)) { shown.add(m.id); add("bot", d.text); delete pending[d.re]; }
      }
      FEED = feed; renderFeed();
      if (snap) { gotSnap = true; board(snap); $("diag").style.display = "none"; }
      else if (total === 0) showErr("אין שום הודעה בערוץ של הסיסמה הזו. כנראה הסיסמה שגויה (הקלדה/אות גדולה/שפה). לחץ 👁 ובדוק, ורענן.");
      else if (okc === 0) showErr("יש הודעות בערוץ אבל לא ניתן לפענח אותן: הסיסמה לא תואמת.");
      $("wait").textContent = Object.keys(pending).length ? `ממתין לתשובה (${Object.keys(pending).length}). הסוכנים בודקים כל עד 5 דקות.` : "";
    } catch (e) { showErr("אין חיבור ל-ntfy.sh (" + (e && e.message || e) + "). מנסה שוב..."); }
  }
  function board(s) {
    const age = Math.round((Date.now() / 1000 - s.ts) / 60);
    $("board").innerHTML = "";
    const row = (t) => { const d = document.createElement("div"); d.textContent = t; $("board").appendChild(d); };
    row(`נתונים מלפני ${age} דק'. Equity $${s.equity}, מזומן $${s.cash}, tick לפני ${s.tick_age_min} דק'.`);
    row(`פוזיציות (${s.positions.length}): ` + s.positions.map((p) => `${p.s} x${p.q}`).join(", "));
    row(`Watchdog: ${s.watchdog.n} ממצאים, ${s.watchdog.critical} קריטיים.`);
    row("סוכנים: " + Object.entries(s.agents).map(([k, v]) => `${k}: ${v}`).join(" | "));
  }
  async function unlock() {
    const p = $("pass").value.trim(); if (!p) { $("lerr").textContent = "הקלד סיסמה."; return; }
    $("unlock").disabled = true; $("unlock").textContent = "מחשב...";
    try { S = await derive(p); } catch (e) { showErr("הצפנה לא נתמכת בדפדפן הזה: " + (e && e.message || e)); $("unlock").disabled = false; $("unlock").textContent = "פתח"; return; } if (p.length >= 20) localStorage.setItem("aoi_k", p);
    $("lock").style.display = "none"; $("app").style.display = "block";
    add("bot", "מחובר. כתוב לי חופשי בעברית ואענה מנתונים אמיתיים (עד 5 דקות). קיצורים: status, positions, scorecard, explain TICKER, watchdog.");
    $("ver").textContent += " | ערוץ " + S.up.slice(7, 12); poll(); setInterval(poll, 8000);
    setTimeout(() => { if (!gotSnap) add("bot", "לא התקבלו נתונים. אם הסיסמה שגויה לא יהיו נתונים לעולם: רענן והקלד שוב (👁 מציג את מה שהקלדת)."); }, 30000);
  }
  async function send() {
    const t = $("msg").value.trim(); if (!t || !S) return; $("msg").value = "";
    const id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); pending[id] = 1; add("me", t); add("bot", "התקבל. ממתין לתשובה, עד 5 דקות (אין שרת דלוק).");
    try { const r = await fetch(`${NTFY}/${S.up}`, { method: "POST", body: await enc(S.key, { id, ts: Date.now() / 1000, text: t, room: ROOM }) }); if (!r.ok) { add("bot", "השרת דחה את ההודעה (קוד " + r.status + "). נסה שוב עוד דקה."); delete pending[id]; } else add("bot", "נשלח ✓ (ערוץ " + S.up.slice(7, 12) + ", קוד " + r.status + "). אם הערוץ לא תואם לשרת, לחץ \"החלף מפתח\" למטה."); }
    catch (e) { add("bot", "שליחה נכשלה: " + (e && e.message || e)); delete pending[id]; }
  }
  window.addEventListener("DOMContentLoaded", () => {
    $("ver").textContent = "גרסה " + VERSION + (window.crypto && crypto.subtle ? "" : " | אין crypto.subtle");
    $("unlock").onclick = unlock; $("lf").onsubmit = (e) => { e.preventDefault(); unlock(); return false; };
    $("eye").onclick = () => { const i = $("pass"); const on = i.style.webkitTextSecurity === "none"; i.style.webkitTextSecurity = on ? "disc" : "none"; };
    $("reset").onclick = () => { try { localStorage.removeItem("aoi_k"); } catch (e) {} location.reload(); }; document.querySelectorAll(".tab").forEach((b) => { b.onclick = () => { ROOM = b.dataset.room; document.querySelectorAll(".tab").forEach((x) => (x.style.opacity = x === b ? 1 : 0.5)); renderFeed(); }; });
    $("send").onclick = send; $("msg").oninput = () => { $("cnt").textContent = "הקלדה נקלטה: " + $("msg").value.length + " תווים"; };
    $("pass").oninput = () => { $("pcnt").textContent = "נקלטו " + $("pass").value.length + " תווים"; };
    $("pass").onpaste = () => setTimeout(() => { $("pcnt").textContent = "נקלטו " + $("pass").value.length + " תווים"; }, 50);
    const hm = location.hash.match(/k=([A-Za-z0-9_-]{20,})/);
    if (hm) { try { localStorage.setItem("aoi_k", hm[1]); } catch (e) { showErr("הדפדפן לא מאפשר שמירה (מצב פרטי?)"); } history.replaceState(null, "", location.pathname + location.search); }
    let p = null; try { p = localStorage.getItem("aoi_k"); } catch (e) {}
    if (p) { $("pass").value = p; unlock(); }
    else $("lerr").textContent = "אין מפתח במכשיר הזה. פתח את הקישור האישי, או הדבק (Paste) את המפתח בשדה.";
  });
}
