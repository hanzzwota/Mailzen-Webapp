/*!
 * MailZen user-api.js — state & data access untuk app.html.
 * Semua operasi saldo melalui RPC (atomik di database). User tidak bisa
 * mengubah saldo/role sendiri karena RLS + column grants.
 */
(() => {
  const { sb, request, toast, CONFIG } = window.mz;

  const normalizeSettings = (s = {}) => ({
    rate: Number(s.reward_rate || 0),
    captchaRate: Number(s.captcha_rate || 0),
    captchaOpen: s.captcha_enabled === true,
    minWithdrawal: Number(s.min_withdrawal || 0),
    fee: Number(s.withdrawal_fee || 0),
    dailyLimit: Number(s.daily_limit || 0),
    batchLimit: Math.max(1, Number(s.batch_limit || 1)),
    depositOpen: s.deposit_open !== false,
    withdrawOpen: s.withdraw_open !== false,
    depositClosedReason: s.deposit_closed_reason || "",
    rules: String(s.rules_text || "").split(/\r?\n/).map((x) => x.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean),
    whatsapp: s.whatsapp_support || "",
    telegram: s.telegram_support || "",
    channel: s.wa_channel_url || "",
    reviewEstimate: s.review_estimate || "",
    requiredPassword: typeof s.required_gmail_password === "string" ? s.required_gmail_password.trim() : "",
    updatedAt: s.updated_at || null,
  });
  const STATUS_LABEL = { pending: "Pending", approved: "Diterima", rejected: "Ditolak" };
  const normalizeSubmission = (r) => ({
    id: r.id, trx: r.trx_code, email: r.email, route: r.route, rate: Number(r.rate || 0), reward: Number(r.reward || 0),
    statusKey: r.status, status: STATUS_LABEL[r.status] || r.status, reason: r.reject_reason || "",
    createdAt: r.created_at, processedAt: r.processed_at, isoDate: window.mz.wibDate(r.created_at),
  });
  const normalizeWithdrawal = (w) => ({
    id: w.id, trx: w.trx_code, provider: w.wallet_provider, number: w.wallet_number, owner: w.wallet_owner,
    amount: Number(w.amount), fee: Number(w.fee), net: Number(w.net_amount), statusKey: w.status,
    status: { pending: "Diproses", approved: "Selesai", rejected: "Ditolak" }[w.status] || w.status,
    reason: w.reject_reason || "", refunded: w.refunded === true, createdAt: w.created_at, processedAt: w.processed_at,
  });

  const state = { user: null, role: "user", profile: null, settings: null, announcements: [], submissions: [], withdrawals: [], generatedGmails: [], loaded: false, error: null };
  const emit = () => window.dispatchEvent(new CustomEvent("mz:state", { detail: state }));

  // ---------- Refresh (no stacking, newest wins) ----------
  let seq = 0, applied = 0, inFlightRefresh = null, queued = false;
  const fetchAll = async () => {
    const uid = state.user.id;
    const [profile, settings, ann, subs, wds, stock] = await Promise.all([
      request("profile", () => sb.from("profiles").select("*").eq("id", uid).single(), { read: true }),
      request("settings", () => sb.from("system_settings").select("*").eq("id", 1).single(), { read: true }),
      request("announcements", () => sb.from("announcements").select("*").eq("is_active", true).order("sort_order"), { read: true }),
      request("submissions", () => sb.from("email_submissions").select("*").eq("user_id", uid).order("created_at", { ascending: false }).limit(1000), { read: true }),
      request("withdrawals", () => sb.from("withdrawals").select("*").eq("user_id", uid).order("created_at", { ascending: false }).limit(200), { read: true }),
      request("gmail-stock", () => sb.from("gmail_stock").select("id,email,password,status,generated_at,submitted_at,used_at").eq("assigned_to", uid).order("generated_at", { ascending: false }).limit(200), { read: true }).catch(() => []),
    ]);
    return { profile, settings, ann, subs, wds, stock };
  };
  const refresh = async () => {
    if (inFlightRefresh) return inFlightRefresh;
    const mySeq = ++seq;
    inFlightRefresh = (async () => {
      try {
        const r = await fetchAll();
        if (mySeq < applied) return; // jangan timpa data yang lebih baru
        applied = mySeq;
        state.profile = r.profile;
        state.settings = normalizeSettings(r.settings);
        state.announcements = (r.ann || []).map((a) => ({ id: a.id, title: a.title, body: a.body }));
        state.submissions = (r.subs || []).map(normalizeSubmission);
        state.withdrawals = (r.wds || []).map(normalizeWithdrawal);
        state.generatedGmails = r.stock || [];
        state.loaded = true; state.error = null;
        if (state.profile?.is_blocked) { await blockedExit(); return; }
        emit();
      } catch (e) {
        state.error = e; emit(); throw e;
      }
    })();
    try { return await inFlightRefresh; } finally { inFlightRefresh = null; }
  };
  const refreshInBackground = () => {
    if (queued) return;
    queued = true;
    setTimeout(async () => {
      if (inFlightRefresh) await inFlightRefresh.catch(() => {});
      queued = false;
      refresh().catch((e) => console.warn("[user-api] refresh gagal:", e.message));
    }, 250);
  };
  const refreshAfterAction = async () => {
    try { await refresh(); }
    catch { toast("warning", "Perubahan tersimpan, tetapi tampilan belum ter-update. Muat ulang halaman."); }
  };

  // ---------- Derived ----------
  const derived = () => {
    const subs = state.submissions; const today = window.mz.wibDate();
    const usedToday = subs.filter((s) => s.isoDate === today).length;
    const limit = state.settings?.dailyLimit || 0;
    return {
      accepted: subs.filter((s) => s.statusKey === "approved").length,
      pending: subs.filter((s) => s.statusKey === "pending").length,
      rejected: subs.filter((s) => s.statusKey === "rejected").length,
      total: subs.length,
      usedToday, dailyLimit: limit, remainingToday: limit > 0 ? Math.max(0, limit - usedToday) : Infinity,
      pendingWithdrawal: state.withdrawals.filter((w) => w.statusKey === "pending").reduce((a, w) => a + w.amount, 0),
    };
  };

  // ---------- Actions ----------
  const submitEmails = async (emails, route = "PW") => {
    const res = await request("submit", () => sb.rpc("submit_emails", { p_emails: emails, p_route: route }));
    await refreshAfterAction();
    return res;
  };
  const generateGmails = async (count = 1) => {
    const rows = await request("generate-gmails", () => sb.rpc("generate_gmails", { p_limit: Number(count) }));
    await refreshAfterAction();
    return rows || [];
  };
  const releaseGeneratedGmail = async (id) => {
    const row = await request(`release-gmail:${id}`, () => sb.rpc("release_generated_gmail", { p_stock_id: id }));
    await refreshAfterAction();
    return row;
  };
  const requestWithdrawal = async (amount) => {
    const res = await request("withdraw", () => sb.rpc("request_withdrawal", { p_amount: Math.round(amount) }));
    await refreshAfterAction();
    return res;
  };
  const updateProfile = async (patch) => {
    const allowed = ["full_name", "avatar_url", "wallet_provider", "wallet_number", "wallet_owner"];
    const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k)));
    const data = await request("profile-update", () => sb.from("profiles").update(clean).eq("id", state.user.id).select().single());
    state.profile = data; emit();
    return data;
  };
  const changePassword = async (current, next) => {
    await request("reauth", () => sb.auth.signInWithPassword({ email: state.user.email, password: current }))
      .catch(() => { throw new Error("Kata sandi saat ini salah."); });
    await request("pw-update", () => sb.auth.updateUser({ password: next, current_password: current }));
    await request("pw-stamp", () => sb.from("profiles").update({ password_changed_at: new Date().toISOString() }).eq("id", state.user.id));
    await refreshAfterAction();
  };
  const uploadAvatar = async (file) => {
    if (!file?.type?.startsWith("image/")) throw new Error("Pilih file gambar yang valid.");
    if (file.size > 2 * 1024 * 1024) throw new Error("Ukuran foto maksimal 2 MB.");
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    const path = `${state.user.id}/avatar-${Date.now()}.${ext}`;
    await request("avatar-upload", () => sb.storage.from("avatars").upload(path, file, { upsert: true, contentType: file.type }));
    return updateProfile({ avatar_url: path });
  };
  const removeAvatar = () => updateProfile({ avatar_url: null });
  const avatarCache = new Map();
  /** avatars bucket privat → URL bertanda tangan (1 jam). */
  const avatarUrl = async (path) => {
    if (!path) return null;
    if (/^https?:/.test(path)) return path;
    const hit = avatarCache.get(path); if (hit && hit.exp > Date.now()) return hit.url;
    const { data, error } = await sb.storage.from("avatars").createSignedUrl(path, 3600);
    if (error) return null;
    avatarCache.set(path, { url: data.signedUrl, exp: Date.now() + 3500e3 });
    return data.signedUrl;
  };
  const logout = async () => {
    await sb.auth.signOut().catch(() => {});
    window.location.replace(CONFIG.PAGES.login);
  };
  const blockedExit = async () => {
    await sb.auth.signOut().catch(() => {});
    window.location.replace(CONFIG.PAGES.login + "?blocked=1");
  };

  // ---------- Realtime + polling ----------
  let channel = null, pollTimer = null;
  const startLive = () => {
    const uid = state.user.id;
    channel = sb.channel("mz-user-" + uid + "-" + Math.random().toString(36).slice(2))
      .on("postgres_changes", { event: "*", schema: "public", table: "system_settings" }, refreshInBackground)
      .on("postgres_changes", { event: "*", schema: "public", table: "announcements" }, refreshInBackground)
      .on("postgres_changes", { event: "*", schema: "public", table: "email_submissions", filter: `user_id=eq.${uid}` }, refreshInBackground)
      .on("postgres_changes", { event: "*", schema: "public", table: "withdrawals", filter: `user_id=eq.${uid}` }, refreshInBackground)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles", filter: `id=eq.${uid}` }, refreshInBackground)
      .subscribe();
    pollTimer = setInterval(() => { if (document.visibilityState === "visible") refresh().catch(() => {}); }, CONFIG.POLL_MS);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refreshInBackground(); });
    window.addEventListener("beforeunload", () => { if (channel) sb.removeChannel(channel); clearInterval(pollTimer); });
  };

  // ---------- Boot ----------
  const init = async () => {
    const { data, error } = await sb.auth.getUser();
    if (error || !data?.user) { window.location.replace(CONFIG.PAGES.login); return false; }
    state.user = data.user;
    state.role = await window.mz.getRole().catch(() => "user");
    await refresh();
    startLive();
    sb.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") window.location.replace(CONFIG.PAGES.login); });
    return true;
  };

  window.UserAPI = { state, init, refresh, refreshInBackground, refreshAfterAction, derived, submitEmails, generateGmails, releaseGeneratedGmail, requestWithdrawal, updateProfile, changePassword, uploadAvatar, removeAvatar, avatarUrl, logout };
})();
