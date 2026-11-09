/*!
 * MailZen admin-api.js
 * Diadaptasi dari pola public/admin-api.js TACHI ADMIN GLOW:
 *  - centralized request handler + dedupe GET (window.mz.request)
 *  - normalisasi data sebelum render, state admin terpisah dari state user
 *  - refresh tanpa tumpukan (refreshInFlight + refreshQueued), polling 15 dtk saat tab terlihat
 *  - Supabase Realtime sebagai pemicu refresh
 *  - optimistic toggle dengan rollback
 *  - bulk approve/reject dengan progres berhasil/gagal
 * Endpoint /api/... Tachi diganti RPC Supabase. Semua validasi role dilakukan di database
 * (assert_admin() di setiap RPC + RLS), bukan hanya di JavaScript.
 */
(() => {
  const { sb, request, toast, CONFIG, wibDate } = window.mz;
  const errorText = (e, fb) => (e && e.message) || fb;

  // ---------------- Normalisasi ----------------
  const normalizeSettings = (s = {}) => ({ ...s,
    reward_rate: Number(s.reward_rate || 0), captcha_rate: Number(s.captcha_rate || 0), min_withdrawal: Number(s.min_withdrawal || 0),
    withdrawal_fee: Number(s.withdrawal_fee || 0), daily_limit: Number(s.daily_limit || 0), batch_limit: Number(s.batch_limit || 1),
    deposit_open: s.deposit_open !== false, withdraw_open: s.withdraw_open !== false, captcha_enabled: s.captcha_enabled === true, required_gmail_password: typeof s.required_gmail_password === "string" ? s.required_gmail_password.trim() : "" });
  const normalize = ({ profiles, submissions, withdrawals, settings, announcements, audit, stats, stock }) => {
    const users = (profiles || []).map((p) => ({ ...p, balance: Number(p.balance || 0), name: p.full_name || p.email?.split("@")[0] || "-", blocked: p.is_blocked === true }));
    const byId = new Map(users.map((u) => [u.id, u]));
    const subs = (submissions || []).map((r) => ({ ...r, rate: Number(r.rate || 0), reward: Number(r.reward || 0), date: Date.parse(r.created_at) || 0, wib: wibDate(r.created_at), user: byId.get(r.user_id) || null }));
    const wds = (withdrawals || []).map((w) => ({ ...w, amount: Number(w.amount), fee: Number(w.fee), net_amount: Number(w.net_amount), date: Date.parse(w.created_at) || 0, user: byId.get(w.user_id) || null }));
    users.forEach((u) => {
      const mine = subs.filter((s) => s.user_id === u.id);
      u.subCount = mine.length; u.trxCount = new Set(mine.map((s) => s.trx_code)).size;
      u.approvedCount = mine.filter((s) => s.status === "approved").length;
      const myW = wds.filter((w) => w.user_id === u.id);
      u.withdrawn = myW.filter((w) => w.status === "approved").reduce((a, w) => a + w.amount, 0);
      u.pendingWd = myW.filter((w) => w.status === "pending").reduce((a, w) => a + w.amount, 0);
    });
    return { users, submissions: subs, withdrawals: wds, settings: normalizeSettings(settings), announcements: announcements || [], audit: audit || [], stats: stats || {}, stock: stock || [] };
  };

  // ---------------- State admin ----------------
  let db = null;
  const listeners = new Set();
  const notify = () => listeners.forEach((fn) => { try { fn(db); } catch (e) { console.error(e); } });

  const fetchAllRows = async (key, build) => {
    const page = 1000, out = [];
    for (let from = 0; from < 20000; from += page) {
      const rows = await request(`${key}:${from}`, () => build().range(from, from + page - 1), { read: true });
      out.push(...rows); if (rows.length < page) break;
    }
    return out;
  };

  let refreshInFlight = null, refreshQueued = false, seq = 0, applied = 0, lastSync = null;
  const refresh = async () => {
    if (refreshInFlight) return refreshInFlight;
    const mySeq = ++seq;
    refreshInFlight = (async () => {
      const [profiles, submissions, withdrawals, settings, announcements, audit, stats, stock] = await Promise.all([
        fetchAllRows("admin/profiles", () => sb.from("profiles").select("*").order("created_at", { ascending: false })),
        fetchAllRows("admin/submissions", () => sb.from("email_submissions").select("*").order("created_at", { ascending: false })),
        fetchAllRows("admin/withdrawals", () => sb.from("withdrawals").select("*").order("created_at", { ascending: false })),
        request("settings", () => sb.from("system_settings").select("*").eq("id", 1).single(), { read: true }),
        request("admin/announcements", () => sb.from("announcements").select("*").order("sort_order"), { read: true }),
        request("admin/audit", () => sb.from("admin_audit_logs").select("*").order("created_at", { ascending: false }).limit(15), { read: true }),
        request("admin/stats", () => sb.rpc("admin_dashboard_stats"), { read: true }),
        fetchAllRows("admin/gmail-stock", () => sb.from("gmail_stock").select("id,email,password,status,assigned_to,generated_at,submitted_at,used_at,created_at").order("created_at", { ascending: false })).catch(() => []),
      ]);
      if (mySeq < applied) return; // hasil lama tidak menimpa hasil lebih baru
      applied = mySeq; lastSync = new Date();
      const pendingToggles = db?.pendingToggles || {};
      db = normalize({ profiles, submissions, withdrawals, settings, announcements, audit, stats, stock });
      // jangan timpa toggle yang sedang disimpan (optimistic)
      Object.entries(pendingToggles).forEach(([k, v]) => (db.settings[k] = v));
      db.pendingToggles = pendingToggles;
      db.lastSync = lastSync;
      notify();
    })();
    try { return await refreshInFlight; } finally { refreshInFlight = null; }
  };
  const refreshAfterAction = async () => {
    try { await refresh(); }
    catch (error) { console.error("Gagal memuat ulang data admin:", error); toast("warning", "Perubahan tersimpan, tetapi tabel belum ter-update. Muat ulang halaman."); }
  };
  const refreshInBackground = () => {
    if (refreshQueued) return;
    refreshQueued = true;
    setTimeout(async () => {
      if (refreshInFlight) await refreshInFlight.catch(() => {});
      refreshQueued = false;
      await refreshAfterAction();
    }, 300);
  };

  // ---------------- Setoran ----------------
  const approveSubmission = (id) => request(`approve:${id}`, () => sb.rpc("admin_approve_submission", { p_id: id }));
  const rejectSubmission = (id, reason) => request(`reject:${id}`, () => sb.rpc("admin_reject_submission", { p_id: id, p_reason: reason }));

  const processing = new Set(); // cegah transaksi ganda dari klik berulang
  const runBulk = async (ids, action, reason, onProgress) => {
    const unique = [...new Set(ids)].filter((id) => !processing.has(id));
    const valid = unique.filter((id) => db.submissions.find((s) => s.id === id && s.status === "pending"));
    let success = 0, failed = 0; const errors = [];
    valid.forEach((id) => processing.add(id));
    try {
      for (const id of valid) {
        try { action === "approve" ? await approveSubmission(id) : await rejectSubmission(id, reason); success++; }
        catch (e) { failed++; errors.push(e.message); console.warn(`Bulk ${action} gagal untuk ${id}:`, e); }
        onProgress?.(success + failed, valid.length, success, failed);
      }
    } finally { valid.forEach((id) => processing.delete(id)); }
    await refreshAfterAction();
    return { success, failed, skipped: ids.length - valid.length, errors };
  };
  const idsFromEmails = (emails) => {
    const wanted = new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean));
    return db.submissions.filter((s) => s.status === "pending" && wanted.has(s.email.toLowerCase())).map((s) => s.id);
  };

  // ---------------- Penarikan ----------------
  const approveWithdrawal = async (id) => { if (processing.has(id)) throw new Error("Sedang diproses"); processing.add(id); try { return await request(`wd-approve:${id}`, () => sb.rpc("admin_approve_withdrawal", { p_id: id })); } finally { processing.delete(id); } };
  const rejectWithdrawal = async (id, reason) => { if (processing.has(id)) throw new Error("Sedang diproses"); processing.add(id); try { return await request(`wd-reject:${id}`, () => sb.rpc("admin_reject_withdrawal", { p_id: id, p_reason: reason })); } finally { processing.delete(id); } };

  // ---------------- User ----------------
  const setBlocked = (id, blocked) => request(`block:${id}`, () => sb.rpc("admin_set_blocked", { p_user: id, p_blocked: blocked }));
  const adjustBalance = (id, amount, note) => request(`adjust:${id}`, () => sb.rpc("admin_adjust_balance", { p_user: id, p_amount: Math.round(amount), p_note: note }));
  const deleteUser = (id) => request(`delete:${id}`, () => sb.rpc("admin_delete_user", { p_user: id }));
  const sendPasswordReset = async (user) => {
    await request(`reset:${user.id}`, () => sb.auth.resetPasswordForEmail(user.email, { redirectTo: location.origin + CONFIG.PAGES.login + "?mode=recovery" }));
    await request(`reset-log:${user.id}`, () => sb.rpc("admin_log_password_reset", { p_user: user.id })).catch(() => {});
  };
  const userTransactions = (id) => request(`tx:${id}`, () => sb.from("transactions").select("*").eq("user_id", id).order("created_at", { ascending: false }).limit(100), { read: true });

  // ---------------- Settings ----------------
  const saveSettings = async (patch) => {
    const saved = await request("settings-save", () => sb.rpc("admin_update_settings", { p: patch }));
    if (saved && db) { db.settings = normalizeSettings(saved); notify(); }
    return saved;
  };
  /** Optimistic toggle: UI langsung berubah, rollback bila backend gagal. */
  const toggleSetting = async (key) => {
    const prev = db.settings[key]; const next = !prev;
    db.settings[key] = next; db.pendingToggles[key] = next; notify();
    try { await saveSettings({ [key]: next }); delete db.pendingToggles[key]; return next; }
    catch (e) { delete db.pendingToggles[key]; db.settings[key] = prev; notify(); throw e; }
  };
  const saveAnnouncements = (items) => request("ann-save", () => sb.rpc("admin_save_announcements", { p_items: items }));
  const addGmailStock = (rows) => request("stock-save", () => sb.rpc("admin_add_gmail_stock", { p_rows: rows }));


  // ---------------- Realtime + polling ----------------
  let channel = null;
  const startLive = () => {
    channel = sb.channel("mz-admin-" + Math.random().toString(36).slice(2));
    ["email_submissions", "withdrawals", "profiles", "system_settings", "announcements", "gmail_stock"].forEach((t) =>
      channel.on("postgres_changes", { event: "*", schema: "public", table: t }, refreshInBackground));
    channel.subscribe();
    setInterval(() => { if (document.visibilityState === "visible") refresh().catch(() => {}); }, CONFIG.POLL_MS);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshInBackground(); });
  };

  /** Gate: sesi wajib ada + role admin divalidasi di database (RPC get_my_role). */
  const init = async () => {
    const { data } = await sb.auth.getUser();
    if (!data?.user) { window.location.replace(CONFIG.PAGES.login); return null; }
    let role = "user";
    try { role = await request("role", () => sb.rpc("get_my_role")); } catch { role = "user"; }
    if (role !== "admin") { window.location.replace(CONFIG.PAGES.app + "?denied=1"); return null; }
    await refresh();
    startLive();
    sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") window.location.replace(CONFIG.PAGES.login); });
    return data.user;
  };
  const logout = async () => { await sb.auth.signOut().catch(() => {}); window.location.replace(CONFIG.PAGES.login); };

  window.AdminAPI = {
    get db() { return db; }, subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    init, refresh, refreshInBackground, refreshAfterAction, errorText,
    approveSubmission, rejectSubmission, runBulk, idsFromEmails, isProcessing: (id) => processing.has(id),
    approveWithdrawal, rejectWithdrawal,
    setBlocked, adjustBalance, deleteUser, sendPasswordReset, userTransactions,
    saveSettings, toggleSetting, saveAnnouncements, addGmailStock, logout,
  };
})();
