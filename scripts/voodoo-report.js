/**
 * Axecleft's VooDoo — the phone's report to the GM.
 *
 * When something doesn't work on a player's phone, the GM can't see the phone. The report gathers what the phone knows
 * (the account and its link, the map setting, whether the VooDoo window opened, the character and the account's permission
 * on it, whether D35E's sheet data could be read, the browser and screen, versions, and the last errors) and whispers it to
 * the GM as a chat message.
 *
 * It can be sent from the phone's Settings (the gear button), and from a banner shown when the VooDoo window doesn't open
 * (the phone is left on Foundry's own desktop screen).
 */

const ERR_MAX = 25;
const errors = [];
let watching = false;

/** Keep the last errors and warnings this page logged (the report sends them). */
export function watchErrors() {
  if (watching) return;
  watching = true;
  const keep = (kind, args) => {
    try {
      const text = [...args].map((a) => (a instanceof Error ? `${a.message}${a.stack ? `\n${String(a.stack).split("\n").slice(1, 4).join("\n")}` : ""}` : typeof a === "object" ? safeJson(a) : String(a))).join(" ");
      errors.push(`[${new Date().toLocaleTimeString()}] ${kind}: ${text}`.slice(0, 800));
      if (errors.length > ERR_MAX) errors.shift();
    } catch (e) { /* never let the log itself fail */ }
  };
  for (const kind of ["error", "warn"]) {
    const orig = console[kind];
    console[kind] = function (...args) { keep(kind, args); return orig.apply(this, args); };
  }
  window.addEventListener("error", (ev) => keep("page error", [ev.error ?? ev.message]));
  window.addEventListener("unhandledrejection", (ev) => keep("unhandled", [ev.reason]));
}
function safeJson(v) { try { return JSON.stringify(v).slice(0, 300); } catch (e) { return String(v); } }

const LEVELS = () => CONST.DOCUMENT_OWNERSHIP_LEVELS ?? { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 };
function levelName(doc, user) {
  if (!doc || !user) return "—";
  try {
    const lv = doc.getUserLevel?.(user) ?? (doc.testUserPermission(user, "OWNER") ? 3 : doc.testUserPermission(user, "OBSERVER") ? 2 : doc.testUserPermission(user, "LIMITED") ? 1 : 0);
    const name = Object.entries(LEVELS()).find(([, v]) => v === lv)?.[0] ?? String(lv);
    return name;
  } catch (e) { return `? (${e.message})`; }
}
function setting(ns, key) { try { return game.settings.get(ns, key); } catch (e) { return "—"; } }

/**
 * Everything the report says, as [section, [[label, value], …]] lists.
 * ctx: { MOD, isMobile, mainOf, hasMap, win (the VooDoo window or null), state (why there is no window) }
 */
export async function collectReport(ctx) {
  const { MOD, isMobile, mainOf, hasMap, win } = ctx;
  const u = game.user, main = mainOf(u);
  const mod = (id) => game.modules.get(id);
  const sections = [];

  sections.push(["Account", [
    ["Account", `${u.name}${u.isGM ? " (GM role)" : ""}`],
    ["Mobile account", isMobile(u) ? "yes" : "no"],
    ["Main account", main ? `${main.name}${main.active ? " (logged in)" : ""}` : "—"],
    ["Map", hasMap(u) ? "on" : "off"],
    ["GM logged in", game.users.activeGM ? game.users.activeGM.name : "no"],
  ]]);

  const actor = (() => { try { return win?.actor ?? null; } catch (e) { return null; } })();
  const assigned = u.character ?? null;
  let owned = [];
  try { owned = win ? win.characters().map((a) => a.name) : [...game.actors].filter((a) => a.testUserPermission(u, "OWNER") && ["character", "npc"].includes(a.type)).map((a) => a.name); } catch (e) { owned = [`? (${e.message})`]; }
  const charRows = [
    ["Assigned character", assigned ? assigned.name : "—"],
    ["This account's permission on it", assigned ? levelName(assigned, u) : "—"],
    ["Main account's permission on it", assigned && main ? levelName(assigned, main) : "—"],
    ...(assigned && main && levelName(assigned, u) !== levelName(assigned, main) ? [["PROBLEM", "the mobile account's permission doesn't match its main account's. The GM reloading while logged in brings them in step (VooDoo syncs ownership on the GM's client)."]] : []),
    ["Characters this account owns", owned.length ? owned.join(", ") : "none"],
    ["Shown on the phone", actor ? actor.name : "—"],
  ];
  const sheetFor = actor ?? assigned;
  if (sheetFor) {
    charRows.push(["Sheet", sheetFor.flags?.core?.sheetClass || "default"]);
    const t0 = performance.now();
    try {
      const data = await sheetFor.sheet?.getData?.();
      const n = (x) => (Array.isArray(x) ? x.length : x && typeof x === "object" ? Object.keys(x).length : 0);
      charRows.push(["D35E sheet data", data ? `read in ${Math.round(performance.now() - t0)} ms (skills ${n(data.skills ?? data.system?.skills)}, spellbooks ${n(data.spellbookData ?? data.spellbooks)}, items ${n(data.items)})` : "empty"]);
    } catch (e) { charRows.push(["D35E sheet data", `FAILED: ${e.message}`]); }
  }
  sections.push(["Character", charRows]);

  sections.push(["VooDoo window", [
    ["Window open", win ? "yes" : `no${ctx.state ? ` (${ctx.state})` : ""}`],
    ["View / tab", win ? `${win.view} / ${win.tab}` : "—"],
    ["Map setting on this browser (core.noCanvas)", String(setting("core", "noCanvas"))],
    ["Map drawn", globalThis.canvas?.ready ? `yes${canvas.scene ? ` (${canvas.scene.name})` : ""}` : "no"],
  ]]);

  const standalone = (() => { try { return matchMedia("(display-mode: standalone)").matches; } catch (e) { return false; } })();
  sections.push(["Phone and browser", [
    ["Browser", navigator.userAgent],
    ["Screen", `${screen.width}×${screen.height}, window ${innerWidth}×${innerHeight}, pixel ratio ${devicePixelRatio}`],
    ["Touch", navigator.maxTouchPoints > 0 ? `yes (${navigator.maxTouchPoints})` : "no"],
    ["Opened from the home screen", standalone ? "yes" : "no"],
    ["Secure (https)", window.isSecureContext ? "yes" : "no"],
  ]]);

  sections.push(["Versions", [
    ["Foundry", game.version ?? game.data?.version ?? "?"],
    ["System", `${game.system?.id} ${game.system?.version ?? ""}`],
    ["VooDoo", mod(MOD)?.version ?? "?"],
    ["Axecleft's Tools", String(globalThis.AxecleftTools?.version ?? "?")],
    ["Active modules", [...game.modules].filter((m) => m.active).map((m) => `${m.id} ${m.version ?? ""}`.trim()).join(", ")],
  ]]);

  sections.push(["Recent errors and warnings", errors.length ? errors.map((e, i) => [String(i + 1), e]) : [["", "none"]]]);
  return sections;
}

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The report as plain text (for copying) and as a chat card. */
export function reportText(sections) {
  return sections.map(([h, rows]) => `== ${h} ==\n${rows.map(([k, v]) => (k ? `${k}: ${v}` : String(v))).join("\n")}`).join("\n\n");
}
function reportHtml(sections, t) {
  const open = new Set(["Account", "Character", "VooDoo window"]);
  return `<div class="ax-voodoo-report"><h3><i class="fas fa-mobile-screen"></i> ${esc(t("VooDoo report from {name}", { name: game.user.name }))}</h3>
    ${sections.map(([h, rows]) => `<details${open.has(h) ? " open" : ""}><summary><b>${esc(h)}</b></summary>${rows.map(([k, v]) => `<div style="word-break:break-word;font-size:0.9em">${k ? `<b>${esc(k)}:</b> ` : ""}${esc(v).replace(/\n/g, "<br>")}</div>`).join("")}</details>`).join("")}</div>`;
}

/** Gather the report and whisper it to the GM(s). Returns the text, so the phone can also show it. */
export async function sendReport(ctx) {
  const t = ctx.t ?? ((s, d) => (d ? String(s).replace(/\{(\w+)\}/g, (m, k) => d[k] ?? m) : s));
  const sections = await collectReport(ctx);
  const text = reportText(sections);
  const gms = [...game.users].filter((u) => u.isGM && !ctx.isMobile(u)).map((u) => u.id);
  if (!gms.length) throw new Error(t("There is no GM account to send the report to."));
  await ChatMessage.create({ content: reportHtml(sections, t), whisper: gms, speaker: { alias: t("VooDoo report") } });
  return text;
}

/**
 * The banner shown when the VooDoo window didn't open on a mobile account (still on Foundry's desktop screen):
 * Reload, or send the report.
 */
export function showFallbackBanner(ctx) {
  if (document.getElementById("ax-voodoo-fallback")) return;
  const t = ctx.t;
  const bar = document.createElement("div");
  bar.id = "ax-voodoo-fallback";
  bar.style.cssText = "position:fixed;left:8px;right:8px;top:8px;z-index:100000;background:#2b1d0e;color:#f0e6d2;border:2px solid #c9a227;border-radius:8px;padding:10px 12px;font-size:16px;box-shadow:0 4px 16px rgba(0,0,0,.6);display:flex;flex-direction:column;gap:8px";
  bar.innerHTML = `<div><i class="fas fa-triangle-exclamation"></i> ${esc(t("The VooDoo phone window didn't open."))} <span style="opacity:.8">${esc(ctx.state ?? "")}</span></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" data-act="reload" style="flex:1;min-height:40px">${esc(t("Reload"))}</button>
      <button type="button" data-act="report" style="flex:1;min-height:40px">${esc(t("Send a report to the GM"))}</button>
      <button type="button" data-act="close" style="flex:0 0 44px;min-height:40px" aria-label="${esc(t("Close"))}">✕</button>
    </div>`;
  bar.addEventListener("click", async (ev) => {
    const act = ev.target.closest("[data-act]")?.dataset.act;
    if (act === "reload") window.location.reload();
    else if (act === "close") bar.remove();
    else if (act === "report") {
      const btn = ev.target.closest("button");
      btn.disabled = true;
      try { await sendReport(ctx); btn.textContent = t("Report sent to the GM."); }
      catch (err) { btn.disabled = false; btn.textContent = t("Couldn't send the report: {error}", { error: err.message }); }
    }
  });
  document.body.append(bar);
}
