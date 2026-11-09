/*!
 * MailZen — konfigurasi Supabase terpusat + helper bersama.
 * Hanya berisi URL project dan publishable (anon) key — aman untuk frontend.
 * JANGAN pernah menaruh service_role key di file ini.
 */
(() => {
  const CONFIG = {
    SUPABASE_URL: "https://veutdpxoyryphmsypuso.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_7D9e28BsnygMQo3DiE_u5A_SlFnI2FV",
    PAGES: { login: "/login.html", app: "/app.html", admin: "/admin.html" },
    POLL_MS: 15000,
  };
  if (!window.supabase?.createClient) {
    document.body.innerHTML = '<p style="color:#eee;font-family:sans-serif;padding:24px">Gagal memuat library Supabase. Periksa koneksi lalu muat ulang.</p>';
    throw new Error("supabase-js tidak termuat");
  }
  const sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "mailzen-auth" },
  });

  // ---------- Formatting ----------
  const rupiah = (v) => "Rp " + Math.max(0, Math.round(Number(v) || 0)).toLocaleString("id-ID");
  const rupiahSigned = (v) => (Number(v) < 0 ? "−" : "+") + rupiah(Math.abs(Number(v) || 0));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const wibDate = (value = Date.now()) => new Date(new Date(value).getTime() + 7 * 3600e3).toISOString().slice(0, 10);
  const fmtDateTime = (v) => v ? new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(v)) + " WIB" : "—";
  const initials = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

  // ---------- Toast ----------
  const toast = (type, message, ms = 3200) => {
    let stack = document.getElementById("mz-toasts");
    if (!stack) { stack = document.createElement("div"); stack.id = "mz-toasts"; stack.className = "mz-toast-stack"; stack.setAttribute("aria-live", "polite"); document.body.appendChild(stack); }
    // Keep the notification stack compact: never show more than 3 alerts.
    while (stack.children.length >= 3) {
      const oldest = stack.firstElementChild;
      if (!oldest) break;
      oldest.remove();
    }
    const el = document.createElement("div");
    el.className = "mz-toast " + (type || "info");
    el.setAttribute("role", type === "error" ? "alert" : "status");
    el.textContent = message;
    stack.appendChild(el);
    requestAnimationFrame(() => el.classList.add("show"));
    setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 250); }, ms);
  };

  // ---------- Centralized request handler (pola admin-api.js Tachi) ----------
  const inFlight = new Map();
  const perf = [];
  const record = (key, startedAt, ok) => {
    perf.push({ key, durationMs: Math.round(performance.now() - startedAt), ok, at: new Date().toISOString() });
    if (perf.length > 100) perf.shift();
    window.mailzenPerformance = perf;
  };
  const friendly = (err) => {
    const msg = String(err?.message || err || "");
    if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) return "Koneksi gagal! Periksa jaringan lalu coba lagi.";
    if (/JWT|session|not authenticated|Silakan login/i.test(msg)) return "Sesi berakhir. Silakan login ulang.";
    if (/permission denied|42501|Akses ditolak/i.test(msg)) return "Akses ditolak.";
    if (/duplicate key|email_submissions_active_email_uniq/i.test(msg)) return "Ada email yang sudah pernah diajukan.";
    return msg || "Terjadi kesalahan. Coba lagi.";
  };
  /**
   * request(key, fn, { read }) — fn mengembalikan Promise<{data, error}> dari supabase-js.
   * Melempar Error bila jaringan gagal atau backend mengembalikan error.
   * Request baca (read:true) dengan key sama di-dedupe selama masih berjalan.
   */
  const request = (key, fn, { read = false } = {}) => {
    if (read && inFlight.has(key)) return inFlight.get(key);
    const startedAt = performance.now();
    const p = (async () => {
      let res;
      try { res = await fn(); }
      catch (cause) {
        record(key, startedAt, false);
        const e = new Error(friendly(cause)); e.isNetworkError = true; e.cause = cause; throw e;
      }
      if (!res || typeof res !== "object") { record(key, startedAt, false); throw new Error("Respons server tidak valid."); }
      if (res.error) {
        record(key, startedAt, false);
        const e = new Error(friendly(res.error)); e.raw = res.error; e.code = res.error.code; throw e;
      }
      record(key, startedAt, true);
      return res.data;
    })();
    if (read) { inFlight.set(key, p); p.then(() => inFlight.delete(key), () => inFlight.delete(key)); }
    return p;
  };

  // ---------- Button loading state ----------
  const withLoading = async (button, label, task) => {
    if (button?.dataset.busy === "1") return;
    const original = button ? button.innerHTML : "";
    if (button) { button.dataset.busy = "1"; button.disabled = true; button.classList.add("mz-loading"); if (label) button.textContent = label; button.setAttribute("aria-busy", "true"); }
    try { return await task(); }
    finally { if (button) { button.dataset.busy = ""; button.disabled = false; button.classList.remove("mz-loading"); button.innerHTML = original; button.removeAttribute("aria-busy"); } }
  };

  // ---------- Auth helpers ----------
  const getRole = () => request("role", () => sb.rpc("get_my_role"), { read: true });
  const go = (page) => window.location.replace(CONFIG.PAGES[page] || page);

  window.mz = { CONFIG, sb, rupiah, rupiahSigned, esc, wibDate, fmtDateTime, initials, toast, request, friendly, withLoading, getRole, go };
})();
