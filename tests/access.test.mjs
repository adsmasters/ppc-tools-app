// Offline tests for the access rules of the pages. Run:  node --test tests/access.test.mjs
// Requirements (owner, 30 Dec 2026): free for clients of AdsMasters, nobody can buy. Whoever had access keeps it for good
// (access_source "free"). A client account is checked again every 30 days and ends only after a clear no.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const file = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const flush = () => new Promise((r) => setTimeout(r, 40));

// Runs a page script with a small fake browser. Returns where the browser went and what was asked.
function browser(script, { page = "dashboard.html", session = { access_token: "tok", user: { id: "u1", email: "a@b.de" } }, row = null, rowError = null, answer = { access: true }, status = 200, down = false, search = "" }) {
  const s = { went: [], asked: 0, sessionStorage: {}, elements: {} };
  const el = (id) => (s.elements[id] ||= { id, style: {}, textContent: "", innerHTML: "", hidden: false, addEventListener() {}, appendChild() {}, classList: { add() {}, remove() {} } });
  const location = { pathname: `/ppc-tools-app/${page}`, search, origin: "https://x.test", hash: "" };
  Object.defineProperty(location, "href", { set: (v) => s.went.push(v), get: () => `https://x.test/ppc-tools-app/${page}` });
  const document = { body: el("body"), getElementById: el, createElement: el, addEventListener() {}, querySelectorAll: () => [], querySelector: () => el("q") };
  const query = { select: () => query, eq: () => query, single: async () => ({ data: row, error: rowError }), maybeSingle: async () => ({ data: row, error: rowError }) };
  const sb = { auth: { getSession: async () => ({ data: { session } }), signOut: async () => ({}) }, from: () => query };
  const window = { supabase: { createClient: () => sb } };
  const fetch = async (url, init) => {
    s.asked++;
    assert.match(String(url), /\/functions\/v1\/activate-access$/);
    assert.equal(init.headers.Authorization, "Bearer tok");
    if (down) throw new Error("network");
    return { ok: status < 400, status, json: async () => answer };
  };
  const names = ["window", "document", "location", "fetch", "sessionStorage", "localStorage", "history", "setTimeout"];
  new Function(...names, script)(window, document, location, fetch, { getItem: () => null, setItem() {}, removeItem() {} }, { getItem: () => null, setItem() {} }, { replaceState() {} }, setTimeout);
  s.window = window;
  s.visible = () => document.body.style.visibility === "visible";
  return s;
}
const guard = (opts) => browser(file("auth-guard.js"), opts);

for (const [why, row] of [
  ["free account, active", { access_source: "free", status: "active", current_period_end: null, updated_at: ago(900) }],
  ["free account, whatever Stripe did to it", { access_source: "free", status: "cancelled", current_period_end: ago(300), updated_at: ago(300) }],
  ["client, checked 5 days ago", { access_source: "client", status: "active", current_period_end: null, updated_at: ago(5) }],
  ["old paid subscription that is still active", { access_source: "stripe", status: "active", current_period_end: ago(50), updated_at: ago(400) }],
  ["old paid subscription, cancelled, paid until later", { access_source: "stripe", status: "cancelled", current_period_end: ago(-30), updated_at: ago(400) }],
]) {
  test(`page opens without a check: ${why}`, async () => {
    const s = guard({ row, answer: { access: false } });
    await flush();
    assert.deepEqual(s.went, []);
    assert.ok(s.visible());
    assert.equal(s.asked, 0);
  });
}
const old = { access_source: "client", status: "active", current_period_end: null, updated_at: ago(31) };
test("client, last check 31 days ago: checked again, still a client -> stays", async () => {
  const s = guard({ row: old });
  await flush();
  assert.equal(s.asked, 1);
  assert.deepEqual(s.went, []);
  assert.ok(s.visible());
});
test("client, last check 31 days ago: clear no -> access page", async () => {
  const s = guard({ row: old, answer: { access: false } });
  await flush();
  assert.deepEqual(s.went, ["pricing.html"]);
});
for (const [why, o] of [["check answers 503", { status: 503, answer: { error: "check_failed" } }], ["no network", { down: true }], ["strange answer", { answer: {} }]]) {
  test(`client, last check 31 days ago: ${why} -> stays in`, async () => {
    const s = guard({ row: old, ...o });
    await flush();
    assert.deepEqual(s.went, []);
    assert.ok(s.visible());
  });
}
test("no access: goes to the access page; not logged in: goes to the login", async () => {
  for (const row of [null, { access_source: "stripe", status: "cancelled", current_period_end: ago(1), updated_at: ago(1) }, { access_source: "client", status: "cancelled", current_period_end: ago(1), updated_at: ago(1) }]) {
    const s = guard({ row });
    await flush();
    assert.deepEqual(s.went, ["pricing.html"]);
  }
  const s = guard({ session: null });
  await flush();
  assert.deepEqual(s.went, ["login.html"]);
});

const accessScript = file("pricing.html").match(/<script>\s*(\/\/ access page[\s\S]*?)<\/script>/)?.[1];
const access = (opts) => { assert.ok(accessScript, "script of the access page not found"); return browser(accessScript, { page: "pricing.html", ...opts }); };
const shown = (s) => Object.values(s.elements).filter((e) => e.id.startsWith("state-") && e.style.display === "block").map((e) => e.id);
test("access page: not logged in -> register or log in, nothing is asked", async () => {
  const s = access({ session: null });
  await flush();
  assert.deepEqual(shown(s), ["state-guest"]);
  assert.equal(s.asked, 0);
});
test("access page: client -> straight to the tools", async () => {
  const s = access({});
  await flush();
  assert.deepEqual(s.went, ["dashboard.html"]);
});
test("access page: no client -> clear message, no loop", async () => {
  const s = access({ answer: { access: false } });
  await flush();
  assert.deepEqual(s.went, []);
  assert.deepEqual(shown(s), ["state-none"]);
});
test("access page: check not possible -> try later, not 'you are no client'", async () => {
  for (const o of [{ status: 503, answer: { error: "check_failed" } }, { down: true }, { answer: {} }]) {
    const s = access(o);
    await flush();
    assert.deepEqual(shown(s), ["state-later"]);
    assert.deepEqual(s.went, []);
  }
});
test("access page: login expired -> login page", async () => {
  const s = access({ status: 401, answer: { error: "x" } });
  await flush();
  assert.deepEqual(s.went, ["login.html"]);
});
test("nothing on the pages sells the tools any more", () => {
  for (const name of ["pricing.html", "dashboard.html", "login.html", "contact.html", "auth-guard.js"]) {
    const text = file(name);
    assert.ok(!/99\s*€|create-checkout-session|checkout=success|zzgl|Jetzt kaufen/i.test(text), `${name} still sells`);
  }
  assert.ok(!/conversion|openPortal|create-portal-session|Abo verwalten/.test(file("dashboard.html")));
  assert.ok(!/nach der ersten Zahlung/.test(file("invoices.html")), "clients never pay, so do not announce a payment");
  assert.match(file("agb.html"), /Für Kunden von AdsMasters ist die Nutzung kostenlos\./);
});

// Supabase answers a second registration with the same address with a user without identities, and sends no mail.
async function register(identities) {
  const script = [...file("login.html").matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes("signUp("));
  const elements = {};
  const el = (id) => (elements[id] ||= { id, style: {}, value: id.startsWith("r-pass") ? "geheim-1234" : "a@firma.de", textContent: "", innerHTML: "", className: "", disabled: false, on: {}, addEventListener(e, f) { this.on[e] = f; }, classList: { add() {}, remove() {}, toggle() {} } });
  const query = { upsert: async () => ({}), select: () => query, eq: () => query, single: async () => ({ data: null }), maybeSingle: async () => ({ data: null }) };
  const sb = { from: () => query, auth: { getSession: async () => ({ data: { session: null } }), getUser: async () => ({ data: { user: null } }), onAuthStateChange() {}, signUp: async () => ({ data: { user: { id: "u1", identities } }, error: null }) } };
  const document = { getElementById: el, querySelectorAll: () => [], querySelector: () => el("q"), addEventListener() {}, body: el("body") };
  const location = { search: "", hash: "", origin: "https://x.test", pathname: "/ppc-tools-app/login.html", href: "" };
  const window = { supabase: { createClient: () => sb }, addEventListener() {}, location };
  new Function("window", "document", "location", "history", script)(window, document, location, { replaceState() {} });
  const button = Object.values(elements).find((e) => e.id === "reg-btn" && e.on.click) || Object.values(elements).find((e) => e.on.submit && /reg/.test(e.id));
  await (button.on.click || button.on.submit)({ preventDefault() {} });
  await flush();
  return Object.values(elements).map((e) => `${e.textContent} ${e.innerHTML}`).join(" ");
}
test("registering with an address that already has an account says so, it does not promise a mail", async () => {
  const text = await register([]);
  assert.match(text, /bereits registriert/);
  assert.ok(!/Konto erstellt!/.test(text));
});
test("a new registration asks to confirm the e-mail address", async () => {
  assert.match(await register([{ id: "1" }]), /Konto erstellt! Bitte bestätige deine E-Mail-Adresse/);
});
