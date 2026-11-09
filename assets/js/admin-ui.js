/* MailZen admin.html — UI rendering & interaksi (data via AdminAPI). */
(() => {
  const { rupiah, rupiahSigned, esc, toast, withLoading, fmtDateTime, initials, wibDate, CONFIG } = window.mz;
  const A = window.AdminAPI;
  const $ = (id) => document.getElementById(id);
  const STATUS = { pending: ["pending", "Pending"], approved: ["approved", "Disetujui"], rejected: ["rejected", "Ditolak"] };
  const WSTATUS = { pending: ["pending", "Pending"], approved: ["approved", "Selesai"], rejected: ["rejected", "Ditolak"] };
  const badge = (s, map = STATUS) => `<span class="badge ${map[s]?.[0] || ""}">${map[s]?.[1] || esc(s)}</span>`;
  const userCell = (u, extra = "") => `<div class="user-cell"><div class="avatar">${esc(initials(u?.name || "?"))}</div><div><strong>${esc(u?.name || "Akun dihapus")}</strong><br/><span class="muted">${esc(u?.email || "-")}</span>${extra}</div></div>`;
  const empty = (title, sub = "") => `<div class="empty-state compact"><strong>${esc(title)}</strong>${sub ? `<span>${esc(sub)}</span>` : ""}</div>`;
  const copy = async (text, label) => { try { await navigator.clipboard.writeText(text); toast("success", label || "Disalin"); } catch { toast("error", "Gagal menyalin. Izin clipboard ditolak."); } };
  const download = (name, content, type) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };

  // ================= Navigasi =================
  const switchView = (view) => {
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === view));
    document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    history.replaceState(null, "", "#" + view); window.scrollTo({ top: 0 });
  };

  // ================= Modal generik =================
  const modal = $("mz-modal");
  const openModal = ({ title, sub = "", body = "", actions = [] }) => {
    $("mz-modal-title").textContent = title; $("mz-modal-sub").textContent = sub; $("mz-modal-body").innerHTML = body;
    const box = $("mz-modal-actions"); box.innerHTML = "";
    [{ label: "Tutup", cls: "secondary", close: true }, ...actions].forEach((a) => {
      const b = document.createElement("button"); b.type = "button"; b.className = a.cls || "primary"; b.textContent = a.label;
      b.onclick = a.close ? closeModal : () => withLoading(b, a.busy || "Memproses…", a.run);
      box.appendChild(b);
    });
    modal.classList.add("open"); modal.setAttribute("aria-hidden", "false");
    setTimeout(() => modal.querySelector("input,textarea,select,button.primary")?.focus(), 60);
  };
  const closeModal = () => { modal.classList.remove("open"); modal.setAttribute("aria-hidden", "true"); };
  modal.addEventListener("click", (e) => { if (e.target === modal || e.target.closest("[data-close-modal]")) closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
  const reasonField = (id = "m-reason") => `<div class="mz-modal-field"><label for="${id}-type">Template alasan</label><select id="${id}-type"><option>Unregist</option><option>Error</option><option>Disable</option><option>Captcha</option><option>Data tidak valid</option><option value="Lainnya">Alasan lain…</option></select></div><div class="mz-modal-field"><label for="${id}">Detail alasan (wajib jika "Alasan lain")</label><textarea id="${id}" maxlength="300"></textarea></div>`;
  const readReason = (id = "m-reason") => {
    const t = $(id + "-type").value, d = $(id).value.trim();
    if (t === "Lainnya" && !d) { toast("warning", "Tulis alasan penolakan."); return null; }
    return t === "Lainnya" ? d : d ? `${t}: ${d}` : t;
  };

  // ================= Overview =================
  const renderOverview = (db) => {
    const s = db.stats;
    const cards = [
      ["Total user", s.total_users, `${s.blocked_users || 0} diblokir`, "blue"],
      ["Total setoran", s.total_submissions, `${s.today_submissions || 0} hari ini (WIB)`, "blue"],
      ["Setoran pending", s.pending_submissions, "Menunggu review", "warning"],
      ["Setoran diterima", s.approved_submissions, `${s.rejected_submissions || 0} ditolak`, "positive"],
      ["Total saldo user", rupiah(s.total_balance), `Reward dibayar ${rupiah(s.total_rewards)}`, "blue"],
      ["Total penarikan", rupiah(s.withdrawn_total), "Sudah ditransfer", "positive"],
      ["Menunggu tarik", rupiah(s.pending_withdrawal_amount), `${s.pending_withdrawals || 0} permintaan`, "danger"],
    ];
    $("stats-grid").innerHTML = cards.map(([l, v, n, t]) => `<article class="stat-card"><div class="stat-top"><span>${l}</span></div><div class="stat-num ${t}">${esc(v ?? 0)}</div><div class="stat-note">${esc(n)}</div></article>`).join("");
    const pend = db.submissions.filter((x) => x.status === "pending");
    const byUser = new Map(); pend.forEach((x) => { const k = x.user_id || "-"; byUser.set(k, (byUser.get(k) || []).concat(x)); });
    $("ov-queue").innerHTML = byUser.size ? [...byUser.values()].sort((a, b) => a.at(-1).date - b.at(-1).date).slice(0, 8).map((rows) => `<div class="queue-row split">${userCell(rows[0].user)}<span>${rows.length} email</span></div>`).join("") : empty("Tidak ada setoran pending", "Semua setoran sudah diproses.");
    const availableStock = (db.stock || []).filter((x) => x.status === "available").length;
    $("ov-stock").innerHTML = `<div class="split"><span>Gmail tersedia</span><strong>${availableStock}</strong></div><div class="split"><span>Total stok</span><span class="muted">${(db.stock || []).length}</span></div>`;
    const days = [...Array(7)].map((_, i) => wibDate(Date.now() - (6 - i) * 864e5));
    const counts = days.map((d) => db.submissions.filter((x) => x.wib === d).length); const max = Math.max(1, ...counts);
    $("ov-chart").innerHTML = days.map((d, i) => `<div class="bar" title="${d}: ${counts[i]} email"><b>${counts[i]}</b><i style="height:${(counts[i] / max) * 100}%"></i><span>${d.slice(5)}</span></div>`).join("");
    $("last-sync").textContent = "Sinkron " + new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Jakarta" }).format(db.lastSync) + " WIB";
  };

  // ================= Setoran =================
  let depStatus = "all"; const selected = new Set(); const openGroups = new Set();
  const filteredSubs = (db) => {
    const q = $("dep-search").value.trim().toLowerCase(), d = $("dep-date").value;
    return db.submissions.filter((x) => (depStatus === "all" || x.status === depStatus) && (!d || x.wib === d) &&
      (!q || x.email.toLowerCase().includes(q) || x.trx_code.toLowerCase().includes(q) || (x.user?.email || "").toLowerCase().includes(q) || (x.user?.name || "").toLowerCase().includes(q)));
  };
  const renderDeposits = (db) => {
    const rows = filteredSubs(db);
    const groups = new Map();
    rows.forEach((x) => { const k = x.user_id || "deleted"; if (!groups.has(k)) groups.set(k, new Map()); const g = groups.get(k); if (!g.has(x.trx_code)) g.set(x.trx_code, []); g.get(x.trx_code).push(x); });
    if (!groups.size) { $("dep-groups").innerHTML = empty("Tidak ada setoran", "Ubah filter atau tunggu setoran baru."); return; }
    const today = wibDate();
    $("dep-groups").innerHTML = [...groups.entries()].slice(0, 200).map(([uid, trxs]) => {
      const all = [...trxs.values()].flat(); const u = all[0].user; const pend = all.filter((x) => x.status === "pending").length;
      const trxList = [...trxs.entries()].sort((a, b) => b[1][0].date - a[1][0].date);
      return `<section class="user-group" data-group="${uid}"><div class="user-group-head">${userCell(u)}<div class="user-group-count"><strong>${all.length} email · ${trxs.size} kiriman</strong><span class="muted">${esc(trxList[0][0])}</span></div><div class="user-group-status">${pend ? `<span class="badge pending">${pend} pending</span>` : `<span class="badge approved">Selesai</span>`}<span class="muted user-balance">${u ? `Saldo ${rupiah(u.balance)}` : ""}</span></div><button class="small-action view-submissions" type="button" data-toggle-group="${uid}" aria-expanded="${openGroups.has(uid) ? "true" : "false"}">${openGroups.has(uid) ? "Tutup Selengkapnya" : "Lihat Selengkapnya"}</button></div><div class="submission-stack" ${openGroups.has(uid) ? "" : "hidden"}>${trxList.map(([trx, items], i) => {
        const tp = items.filter((x) => x.status === "pending").length; const isNew = items[0].wib === today && i === 0 && trxList.length > 1;
        return `<article class="submission-card${isNew ? " new-submission" : ""}"><div class="submission-card-head"><div><div class="submission-card-title">Kiriman #${trxList.length - i} ${isNew ? '<span class="new-badge">(New)</span>' : ""}</div><span class="submission-card-meta">${esc(fmtDateTime(items[0].created_at))} · ${esc(trx)} · ${esc(items[0].route)} · ${rupiah(items[0].rate)}/email</span></div>${tp ? badge("pending") : badge(items.every((x) => x.status === "approved") ? "approved" : items.every((x) => x.status === "rejected") ? "rejected" : "approved")}</div>
        <div class="submitted-label">Daftar email yang disetor <span>${items.length} email</span></div><div class="gmail-review-list">${items.map((x) => `<label class="gmail-review-row"><input class="gmail-check" type="checkbox" value="${x.id}" ${x.status !== "pending" ? "disabled" : ""} ${selected.has(x.id) ? "checked" : ""} aria-label="Pilih ${esc(x.email)}"/><span class="gmail-address">${esc(x.email)}</span><span class="gmail-status ${STATUS[x.status][0]}">${STATUS[x.status][1]}${x.reject_reason ? " · " + esc(x.reject_reason) : ""}</span><button aria-label="Detail ${esc(x.email)}" class="wallet-copy" data-detail="${x.id}" type="button">ⓘ</button></label>`).join("")}</div>
        <div class="review-actions" data-trx="${esc(trx)}"><button class="small-action" type="button" data-select-trx="${esc(trx)}">Pilih semua pending</button><button class="approve-selected" type="button" data-review="approve">Setujui terpilih</button><button class="reject-selected" type="button" data-review="reject">Tolak terpilih</button><button class="small-action" type="button" data-copy-trx="${esc(trx)}">Salin semua email</button></div></article>`;
      }).join("")}</div></section>`;
    }).join("");
  };
  const reviewSelected = (action, ids) => {
    ids = ids.filter((id) => A.db.submissions.find((s) => s.id === id && s.status === "pending"));
    if (!ids.length) return toast("warning", "Pilih minimal satu email pending terlebih dahulu.");
    const emails = ids.map((id) => A.db.submissions.find((s) => s.id === id).email);
    const preview = `<div class="selected-preview">${emails.slice(0, 50).map((e) => `<span class="selected-email">${esc(e)}</span>`).join("")}${emails.length > 50 ? `<span class="selected-email">+${emails.length - 50} lagi</span>` : ""}</div>`;
    openModal({ title: action === "approve" ? "Setujui email terpilih" : "Tolak email terpilih", sub: `${ids.length} email dipilih`,
      body: preview + (action === "reject" ? reasonField() : `<p class="muted">Reward dihitung dari harga saat pengajuan dan langsung masuk ke saldo user.</p>`),
      actions: [{ label: action === "approve" ? "Setujui" : "Tolak email", cls: action === "approve" ? "primary" : "reject-selected", run: async () => {
        let reason = null; if (action === "reject") { reason = readReason(); if (!reason) return; }
        const r = await A.runBulk(ids, action, reason);
        ids.forEach((id) => selected.delete(id)); closeModal();
        toast(r.failed ? "warning" : "success", `${action === "approve" ? "Setuju" : "Tolak"}: ${r.success} berhasil, ${r.failed} gagal${r.skipped ? `, ${r.skipped} dilewati` : ""}.${r.failed ? " " + r.errors[0] : ""}`);
      } }] });
  };
  const subDetail = (id) => {
    const x = A.db.submissions.find((s) => s.id === id); if (!x) return;
    openModal({ title: "Detail transaksi", sub: x.trx_code, body: `<dl class="mz-kv"><dt>Email</dt><dd>${esc(x.email)}</dd><dt>User</dt><dd>${esc(x.user?.name || "-")} (${esc(x.user?.email || "-")})</dd><dt>Jalur</dt><dd>${esc(x.route)}</dd><dt>Harga snapshot</dt><dd>${rupiah(x.rate)}</dd><dt>Status</dt><dd>${badge(x.status)}</dd><dt>Reward</dt><dd>${rupiah(x.reward)}</dd><dt>Alasan</dt><dd>${esc(x.reject_reason || "-")}</dd><dt>Dikirim</dt><dd>${esc(fmtDateTime(x.created_at))}</dd><dt>Diproses</dt><dd>${esc(fmtDateTime(x.processed_at))}</dd></dl>`,
      actions: x.status === "pending" ? [{ label: "Setujui", run: async () => { try { await A.approveSubmission(x.id); closeModal(); toast("success", "Setoran disetujui, saldo user bertambah."); await A.refreshAfterAction(); } catch (e) { toast("error", "Gagal menyetujui: " + e.message); } } }, { label: "Tolak…", cls: "reject-selected", run: async () => reviewSelected("reject", [x.id]) }] : [] });
  };
  $("dep-groups").addEventListener("change", (e) => { if (e.target.matches(".gmail-check")) e.target.checked ? selected.add(e.target.value) : selected.delete(e.target.value); });
  $("dep-groups").addEventListener("click", (e) => {
    const toggle = e.target.closest("[data-toggle-group]");
    if (toggle) {
      const uid = toggle.dataset.toggleGroup;
      if (openGroups.has(uid)) openGroups.delete(uid); else openGroups.add(uid);
      renderDeposits(A.db);
      return;
    }
    const card = e.target.closest(".submission-card");
    const sel = e.target.closest("[data-select-trx]"); if (sel) { card.querySelectorAll(".gmail-check:not(:disabled)").forEach((c) => { c.checked = true; selected.add(c.value); }); return; }
    const rv = e.target.closest("[data-review]"); if (rv) return reviewSelected(rv.dataset.review, [...card.querySelectorAll(".gmail-check:checked")].map((c) => c.value));
    const cp = e.target.closest("[data-copy-trx]"); if (cp) return copy(A.db.submissions.filter((s) => s.trx_code === cp.dataset.copyTrx).map((s) => s.email).join("\n"), "Semua email transaksi disalin");
    const dt = e.target.closest("[data-detail]"); if (dt) { e.preventDefault(); return subDetail(dt.dataset.detail); }
  });
  $("mz-modal-body").addEventListener("change", (e) => {
    if (e.target.matches(".gmail-check")) e.target.checked ? selected.add(e.target.value) : selected.delete(e.target.value);
  });
  $("mz-modal-body").addEventListener("click", (e) => {
    const card = e.target.closest(".submission-card");
    const sel = e.target.closest("[data-select-trx]");
    if (sel && card) { card.querySelectorAll(".gmail-check:not(:disabled)").forEach((c) => { c.checked = true; selected.add(c.value); }); return; }
    const rv = e.target.closest("[data-review]");
    if (rv && card) return reviewSelected(rv.dataset.review, [...card.querySelectorAll(".gmail-check:checked")].map((c) => c.value));
    const cp = e.target.closest("[data-copy-trx]");
    if (cp) return copy(A.db.submissions.filter((s) => s.trx_code === cp.dataset.copyTrx).map((s) => s.email).join("\n"), "Semua email transaksi disalin");
    const dt = e.target.closest("[data-detail]");
    if (dt) { e.preventDefault(); return subDetail(dt.dataset.detail); }
  });
  $("dep-tabs").addEventListener("click", (e) => { const t = e.target.closest("[data-status]"); if (!t) return; depStatus = t.dataset.status; $("dep-tabs").querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === t)); renderDeposits(A.db); });
  $("dep-search").addEventListener("input", () => renderDeposits(A.db)); $("dep-date").addEventListener("change", () => renderDeposits(A.db));
  document.querySelectorAll("[data-export]").forEach((b) => b.addEventListener("click", () => {
    const list = filteredSubs(A.db).filter((x) => x.status === b.dataset.export);
    if (!list.length) return toast("warning", "Belum ada email untuk diekspor.");
    const csv = b.dataset.format === "csv";
    const quote = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    // CSV hanya memuat Gmail, jalur, status, dan waktu.
    const headers = ["gmail", "jalur", "status", "waktu"];
    const rows = list.map((x) => [
      x.email,
      x.route || "",
      STATUS[x.status]?.[1] || x.status,
      x.processed_at || x.created_at || ""
    ]);
    const content = csv ? "\\uFEFF" + headers.map(quote).join(",") + "\\n" + rows.map((r) => r.map(quote).join(",")).join("\\n") + "\\n" : list.map((x) => x.email).join("\\n") + "\\n";
    download(`mailzen-${b.dataset.export}-${wibDate()}.${b.dataset.format}`, content, csv ? "text/csv;charset=utf-8" : "text/plain;charset=utf-8");
    toast("success", `${list.length} email diekspor (${b.dataset.format.toUpperCase()}).`);
  }));

  // Bulk dari daftar email (pola Tachi)
  const bulkFromEmails = (action) => withLoading(document.querySelector(`[data-act="bulk-${action}"]`), "Memproses…", async () => {
    const emails = [...new Set($("bulk-emails").value.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
    if (!emails.length) return toast("warning", "Masukkan minimal satu email.");
    const ids = A.idsFromEmails(emails);
    if (!ids.length) return toast("warning", "Tidak ada email yang cocok dengan setoran pending.");
    let reason = null;
    if (action === "reject") { const t = $("bulk-reason-type").value, d = $("bulk-reason").value.trim(); if (t === "Lainnya" && !d) return toast("warning", "Tulis alasan penolakan sendiri."); reason = t === "Lainnya" ? d : d ? `${t}: ${d}` : t; }
    if (!confirm(`${action === "approve" ? "Setujui" : "Tolak"} ${ids.length} email pending${reason ? ` dengan alasan "${reason}"` : ""}?`)) return;
    const st = $("bulk-status"); st.textContent = `Memproses 0/${ids.length}…`;
    const r = await A.runBulk(ids, action, reason, (done, total, ok, fail) => (st.textContent = `Memproses ${done}/${total} · ${ok} berhasil · ${fail} gagal`));
    st.textContent = `Selesai: ${r.success} berhasil, ${r.failed} gagal.`;
    toast(r.failed ? "warning" : "success", `Bulk ${action === "approve" ? "setuju" : "tolak"}: ${r.success} berhasil, ${r.failed} gagal.`);
    if (!r.failed) $("bulk-emails").value = "";
  });

  // Rekap harian WIB
  let recapDate = wibDate();
  const renderRecap = (db) => {
    $("recap-date").value = recapDate;
    const rows = db.submissions.filter((x) => x.wib === recapDate);
    const p = rows.filter((x) => x.status === "pending"), a = rows.filter((x) => x.status === "approved"), r = rows.filter((x) => x.status === "rejected");
    $("recap-stats").innerHTML = [[new Set(rows.map((x) => x.trx_code)).size, "transaksi"], [rows.length, "email"], [a.length, "diterima"], [p.length, "pending"], [r.length, "ditolak"], [rupiah(a.reduce((s, x) => s + x.reward, 0)), "reward"]].map(([v, l]) => `<div><strong>${esc(v)}</strong>${l}</div>`).join("");
    $("recap-pending").value = p.map((x) => x.email).join("\n"); $("recap-accepted").value = a.map((x) => x.email).join("\n");
  };
  document.querySelectorAll("[data-recap]").forEach((b) => b.addEventListener("click", () => { recapDate = b.dataset.recap === "today" ? wibDate() : wibDate(Date.now() - 864e5); renderRecap(A.db); }));
  $("recap-date").addEventListener("change", (e) => { recapDate = e.target.value || wibDate(); renderRecap(A.db); });

  // ================= Stok Gmail =================
  const renderStock = (db) => {
    const rows = db.stock || [];
    if (!$("stock-list")) return;
    const stockLabels = { available: "Tersedia", generated: "Generated", submitted: "Submitted", rejected: "Ditolak", used: "Terpakai / Disetujui" };
    const markup = rows.length ? `<div class="gmail-items">${rows.slice(0, 500).map((x) => `<div class="gmail-item"><span>${esc(x.email)}</span><span class="badge ${x.status === "available" ? "approved" : x.status === "generated" || x.status === "submitted" ? "pending" : x.status === "used" ? "approved" : "rejected"}">${esc(stockLabels[x.status] || x.status)}</span></div>`).join("")}</div><p class="stock-footnote">${rows.filter((x) => x.status === "available").length} Gmail tersedia dari ${rows.length} total. Gmail terpakai/disetujui dibersihkan otomatis setiap 00:00 WIB.</p>` : empty("Belum ada stok Gmail", "Tambahkan stok resmi melalui form di atas.");
    $("stock-list").innerHTML = markup;
    $("stock-modal-body").innerHTML = markup;
    $("stock-summary-count").textContent = `${rows.filter((x) => x.status === "available").length} tersedia · ${rows.length} total`;
  };
  const saveStock = () => withLoading(document.querySelector('[data-act="stock-save"]'), "Menyimpan…", async () => {
    const rows = $("stock-input").value.split(/\r?\n/).map((line) => ({ email: line.trim().toLowerCase() })).filter((x) => x.email);
    if (!rows.length || rows.some((x) => !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(x.email))) return toast("warning", "Isi setiap baris dengan alamat Gmail yang valid.");
    try { const count = await A.addGmailStock(rows); $("stock-input").value = ""; $("stock-status").textContent = `${count || rows.length} stok disimpan.`; toast("success", "Stok Gmail tersimpan."); await A.refreshAfterAction(); } catch (e) { toast("error", "Gagal menyimpan stok: " + e.message); }
  });
  $("stock-input")?.addEventListener("input", () => { $("stock-status").textContent = ""; });
  $("stock-view")?.addEventListener("click", () => { $("stock-modal").classList.add("open"); $("stock-modal").setAttribute("aria-hidden", "false"); });
  $("stock-modal")?.addEventListener("click", (e) => { if (e.target.id === "stock-modal" || e.target.closest("[data-close-stock]")) { $("stock-modal").classList.remove("open"); $("stock-modal").setAttribute("aria-hidden", "true"); } });

  // ================= Penarikan =================
  const renderWithdrawals = (db) => {
    const q = $("wd-search").value.trim().toLowerCase(), f = $("wd-filter").value;
    const rows = db.withdrawals.filter((w) => (f === "all" || w.status === f) && (!q || [w.trx_code, w.wallet_number, w.wallet_provider, w.wallet_owner, w.user?.email, w.user?.name, w.status].some((v) => String(v || "").toLowerCase().includes(q))));
    $("wd-body").innerHTML = rows.length ? rows.map((w) => `<tr><td>${userCell(w.user, `<br/><span class="muted">${esc(w.trx_code)} · ${esc(fmtDateTime(w.created_at))}</span>`)}</td><td><strong>${esc(w.wallet_provider)}</strong><br/><span class="wallet-line"><span class="wallet-number">${esc(w.wallet_number)}</span><button aria-label="Salin nomor" class="wallet-copy" data-copy="${esc(w.wallet_number)}" type="button">⧉</button></span><br/><span class="muted">a.n. ${esc(w.wallet_owner)}</span></td><td>${rupiah(w.amount)}</td><td>${rupiah(w.fee)}</td><td><strong>${rupiah(w.net_amount)}</strong></td><td>${badge(w.status, WSTATUS)}${w.reject_reason ? `<br/><span class="muted">${esc(w.reject_reason)}${w.refunded ? " · refund" : ""}</span>` : ""}</td><td><div class="action-row">${w.status === "pending" ? `<button class="small-action" type="button" data-wd-acc="${w.id}">ACC</button><button class="small-action" type="button" data-wd-rej="${w.id}">Tolak</button>` : `<span class="muted">${esc(fmtDateTime(w.processed_at))}</span>`}</div></td></tr>`).join("")
      : `<tr><td colspan="7">${empty("Tidak ada penarikan", "Permintaan baru akan muncul otomatis.")}</td></tr>`;
  };
  $("wd-body").addEventListener("click", (e) => {
    const c = e.target.closest("[data-copy]"); if (c) return copy(c.dataset.copy, "Nomor tujuan disalin");
    const acc = e.target.closest("[data-wd-acc]");
    if (acc) { const w = A.db.withdrawals.find((x) => x.id === acc.dataset.wdAcc); return openModal({ title: "ACC penarikan", sub: w.trx_code, body: `<dl class="mz-kv"><dt>E-wallet</dt><dd>${esc(w.wallet_provider)}</dd><dt>Nomor</dt><dd>${esc(w.wallet_number)}</dd><dt>Pemilik</dt><dd>${esc(w.wallet_owner)}</dd><dt>Transfer</dt><dd><strong>${rupiah(w.net_amount)}</strong></dd></dl><p class="muted">Pastikan dana sudah ditransfer sebelum menandai selesai.</p>`, actions: [{ label: "Tandai selesai", run: async () => { try { await A.approveWithdrawal(w.id); closeModal(); toast("success", "Penarikan ditandai selesai."); await A.refreshAfterAction(); } catch (err) { toast("error", "Gagal ACC: " + err.message); } } }] }); }
    const rej = e.target.closest("[data-wd-rej]");
    if (rej) { const w = A.db.withdrawals.find((x) => x.id === rej.dataset.wdRej); return openModal({ title: "Tolak penarikan", sub: `${w.trx_code} · ${rupiah(w.amount)} akan dikembalikan ke saldo user`, body: reasonField("w-reason"), actions: [{ label: "Tolak & refund", cls: "reject-selected", run: async () => { const reason = readReason("w-reason"); if (!reason) return; try { const r = await A.rejectWithdrawal(w.id, reason); closeModal(); toast("success", r?.refunded ? "Penarikan ditolak, saldo dikembalikan." : "Penarikan ditolak."); await A.refreshAfterAction(); } catch (err) { toast("error", "Gagal menolak: " + err.message); } } }] }); }
  });
  $("wd-search").addEventListener("input", () => renderWithdrawals(A.db)); $("wd-filter").addEventListener("change", () => renderWithdrawals(A.db));

  // ================= User =================
  const renderUsers = (db) => {
    const q = $("us-search").value.trim().toLowerCase(), f = $("us-filter").value;
    const rows = db.users.filter((u) => (f === "all" || (f === "blocked" ? u.blocked : !u.blocked)) && (!q || [u.name, u.email, u.id].some((v) => String(v).toLowerCase().includes(q))));
    $("us-body").innerHTML = rows.length ? rows.map((u) => `<tr><td>${userCell(u)}</td><td>${u.subCount} email<br/><span class="muted">${u.trxCount} kiriman · ${u.approvedCount} diterima</span></td><td class="positive">${rupiah(u.balance)}</td><td>${rupiah(u.withdrawn)}<br/><span class="muted">${u.pendingWd ? rupiah(u.pendingWd) + " pending" : "—"}</span></td><td>${u.blocked ? '<span class="badge rejected">Diblokir</span>' : '<span class="badge approved">Aktif</span>'}</td><td><div class="action-row"><button class="small-action" type="button" data-user="${u.id}">Detail</button><button class="small-action" type="button" data-block="${u.id}">${u.blocked ? "Buka blokir" : "Blokir"}</button></div></td></tr>`).join("")
      : `<tr><td colspan="6">${empty("Tidak ada user")}</td></tr>`;
  };
  const TX = { reward: "Reward setoran", withdraw_hold: "Reservasi penarikan", withdraw_refund: "Refund penarikan", adjustment: "Koreksi admin" };
  const userDetail = async (id) => {
    const u = A.db.users.find((x) => x.id === id); if (!u) return;
    openModal({ title: u.name, sub: u.email, body: `<div class="mz-skel-line"></div><div class="mz-skel-line"></div>` });
    let tx = []; try { tx = await A.userTransactions(id); } catch (e) { toast("error", "Gagal memuat transaksi: " + e.message); }
    openModal({ title: u.name, sub: u.email, body: `<dl class="mz-kv"><dt>UID</dt><dd>${esc(u.id)}</dd><dt>Saldo</dt><dd><strong>${rupiah(u.balance)}</strong></dd><dt>E-wallet</dt><dd>${u.wallet_provider ? `${esc(u.wallet_provider)} · ${esc(u.wallet_number)} · ${esc(u.wallet_owner)}` : "-"}</dd><dt>Bergabung</dt><dd>${esc(fmtDateTime(u.created_at))}</dd><dt>Status</dt><dd>${u.blocked ? "Diblokir" : "Aktif"}</dd><dt>Setoran</dt><dd>${u.subCount} email · ${u.approvedCount} diterima</dd></dl>
      <h3 style="font-size:13px;margin:6px 0">Riwayat transaksi saldo</h3><div class="mz-tx">${tx.length ? tx.map((t) => `<div class="mz-row"><div><strong>${esc(TX[t.type] || t.type)}</strong><small>${esc(t.note)} · ${esc(fmtDateTime(t.created_at))}</small></div><div style="text-align:right"><strong>${rupiahSigned(t.amount)}</strong><small>Saldo ${rupiah(t.balance_after)}</small></div></div>`).join("") : '<div class="mz-empty">Belum ada transaksi.</div>'}</div>
      <h3 style="font-size:13px;margin:16px 0 0">Koreksi saldo (tercatat di audit log)</h3><div class="mz-modal-field"><label for="adj-amount">Nominal (+ tambah / − kurang)</label><input id="adj-amount" type="number" step="1" placeholder="-5000 atau 10000"></div><div class="mz-modal-field"><label for="adj-note">Catatan (opsional)</label><input id="adj-note" maxlength="200" placeholder="Tambahkan catatan jika diperlukan"></div>`,
      actions: [
        { label: "Simpan koreksi", run: async () => { const amt = Number($("adj-amount").value), note = $("adj-note").value.trim(); if (!amt) return toast("warning", "Isi nominal koreksi selain 0."); try { const nb = await A.adjustBalance(u.id, amt, note); toast("success", `Saldo dikoreksi. Saldo baru ${rupiah(nb)}.`); await A.refreshAfterAction(); userDetail(u.id); } catch (e) { toast("error", "Koreksi gagal: " + e.message); } } },
        { label: "Kirim reset password", cls: "secondary", run: async () => { try { await A.sendPasswordReset(u); toast("success", `Link reset password dikirim ke ${u.email}.`); } catch (e) { toast("error", "Gagal mengirim reset: " + e.message); } } },
        { label: u.blocked ? "Buka blokir" : "Blokir", cls: "secondary", run: async () => { await toggleBlock(u.id); closeModal(); } },
        { label: "Hapus akun", cls: "danger-btn", run: async () => { if (!confirm(`Hapus akun ${u.email}? Riwayat transaksi tetap disimpan untuk audit. Tindakan ini tidak bisa dibatalkan.`)) return; try { await A.deleteUser(u.id); closeModal(); toast("success", "Akun dihapus."); await A.refreshAfterAction(); } catch (e) { toast("error", "Gagal menghapus: " + e.message); } } },
      ] });
  };
  const toggleBlock = async (id) => {
    const u = A.db.users.find((x) => x.id === id);
    try { await A.setBlocked(id, !u.blocked); toast("success", u.blocked ? "Blokir dibuka." : "User diblokir."); await A.refreshAfterAction(); }
    catch (e) { toast("error", "Gagal: " + e.message); }
  };
  $("us-body").addEventListener("click", (e) => {
    const d = e.target.closest("[data-user]"); if (d) return userDetail(d.dataset.user);
    const b = e.target.closest("[data-block]"); if (b) return withLoading(b, "…", () => toggleBlock(b.dataset.block));
  });
  $("us-search").addEventListener("input", () => renderUsers(A.db)); $("us-filter").addEventListener("change", () => renderUsers(A.db));

  // ================= Settings =================
  let settingsDirty = false, annDraft = null;
  const fillSettings = (db, force) => {
    document.querySelectorAll("[data-toggle]").forEach((t) => { const on = !!db.settings[t.dataset.toggle]; t.classList.toggle("on", on); t.setAttribute("aria-checked", on); });
    if (settingsDirty && !force) return;
    document.querySelectorAll("[data-setting]").forEach((i) => (i.value = db.settings[i.dataset.setting] ?? ""));
    annDraft = db.announcements.map((a) => ({ title: a.title, body: a.body, is_active: a.is_active }));
    renderAnn();
  };
  const renderAnn = () => {
    $("ann-list").innerHTML = annDraft.length ? annDraft.map((a, i) => `<div class="ann-item" data-ann="${i}"><div class="ann-head"><strong>Slide ${i + 1}</strong><div class="action-row"><label class="muted"><input type="checkbox" class="mz-check" data-ann-field="is_active" ${a.is_active ? "checked" : ""}> Aktif</label><button class="small-action" type="button" data-ann-del="${i}" aria-label="Hapus slide ${i + 1}">Hapus</button></div></div><input data-ann-field="title" maxlength="120" placeholder="Judul" value="${esc(a.title)}" aria-label="Judul slide ${i + 1}"><textarea data-ann-field="body" maxlength="1000" placeholder="Isi pengumuman" aria-label="Isi slide ${i + 1}">${esc(a.body)}</textarea></div>`).join("") : empty("Belum ada pengumuman");
  };
  $("settings").addEventListener("input", (e) => {
    if (e.target.matches("[data-setting]")) settingsDirty = true;
    const it = e.target.closest("[data-ann]"); if (it && e.target.dataset.annField) { settingsDirty = true; const f = e.target.dataset.annField; annDraft[+it.dataset.ann][f] = f === "is_active" ? e.target.checked : e.target.value; }
  });
  $("settings").addEventListener("change", (e) => { const it = e.target.closest("[data-ann]"); if (it && e.target.dataset.annField === "is_active") { settingsDirty = true; annDraft[+it.dataset.ann].is_active = e.target.checked; } });
  $("ann-list").addEventListener("click", (e) => { const d = e.target.closest("[data-ann-del]"); if (d) { annDraft.splice(+d.dataset.annDel, 1); settingsDirty = true; renderAnn(); } });
  document.querySelectorAll("[data-toggle]").forEach((t) => t.addEventListener("click", async () => {
    if (t.getAttribute("aria-busy") === "true") return;
    t.setAttribute("aria-busy", "true"); const label = t.getAttribute("aria-label");
    try { const v = await A.toggleSetting(t.dataset.toggle); toast("success", `${label} ${v ? "dibuka" : "ditutup"}.`); }
    catch (e) { toast("error", `Gagal mengubah ${label}: ${e.message}`); }
    finally { t.removeAttribute("aria-busy"); }
  }));
  const saveAll = () => withLoading(document.querySelector('[data-act="settings-save"]'), "Menyimpan…", async () => {
    const patch = {};
    for (const i of document.querySelectorAll("[data-setting]")) {
      if (i.hasAttribute("data-num")) { const n = Number(String(i.value).replace(/\D/g, "")); if (!Number.isFinite(n) || i.value === "") { toast("warning", "Nilai angka tidak valid: " + i.previousElementSibling.textContent); i.focus(); return; } patch[i.dataset.setting] = n; }
      else patch[i.dataset.setting] = i.value.trim();
    }
    if (patch.batch_limit < 1) return toast("warning", "Maksimal email per pengajuan minimal 1.");
    const anns = annDraft.filter((a) => a.title.trim() && a.body.trim());
    try {
      await A.saveSettings(patch);
      await A.saveAnnouncements(anns);
      settingsDirty = false; toast("success", "Konfigurasi tersimpan & langsung berlaku di aplikasi user.");
      await A.refreshAfterAction(); fillSettings(A.db, true);
    } catch (e) { toast("error", "Gagal menyimpan konfigurasi: " + e.message); }
  });

  // ================= Global actions =================
  document.addEventListener("click", (e) => {
    const v = e.target.closest("[data-view]"); if (v) return switchView(v.dataset.view);
    const l = e.target.closest("[data-view-link]"); if (l) return switchView(l.dataset.viewLink);
    const a = e.target.closest("[data-act]"); if (!a) return;
    const act = a.dataset.act;
    if (act === "refresh") return withLoading(a, "Memuat…", async () => { try { await A.refresh(); toast("success", "Data diperbarui."); } catch (err) { toast("error", "Gagal memuat: " + err.message); } });
    if (act === "logout") return withLoading(a, "Keluar…", () => A.logout());
    if (act === "user-mode") return (window.location.href = CONFIG.PAGES.app);
    if (act === "stock-save") return saveStock();
    if (act === "bulk-approve") return bulkFromEmails("approve");
    if (act === "bulk-reject") return bulkFromEmails("reject");
    if (act === "recap-copy") { const v2 = $(a.dataset.which === "pending" ? "recap-pending" : "recap-accepted").value; if (!v2) return toast("warning", "Belum ada email untuk disalin."); return copy(v2, `${v2.split("\n").length} email disalin.`); }
    if (act === "recap-export") { const p = $("recap-pending").value, ac = $("recap-accepted").value; if (!p && !ac) return toast("warning", "Belum ada data rekap untuk diekspor."); download(`rekap-mailzen-${recapDate}.txt`, `Rekap Setoran MailZen ${recapDate} (WIB)\n\nEMAIL PENDING\n${p || "-"}\n\nEMAIL DITERIMA\n${ac || "-"}\n`, "text/plain;charset=utf-8"); return toast("success", `Rekap ${recapDate} diekspor.`); }
    if (act === "settings-save") return saveAll();
    if (act === "settings-reset") { settingsDirty = false; fillSettings(A.db, true); return toast("success", "Perubahan dibatalkan."); }
    if (act === "ann-add") { annDraft.push({ title: "", body: "", is_active: true }); settingsDirty = true; renderAnn(); }
  });

  const renderAll = (db) => { if (!db) return; renderOverview(db); renderDeposits(db); renderRecap(db); renderStock(db); renderWithdrawals(db); renderUsers(db); fillSettings(db); };
  A.subscribe(renderAll);

  (async () => {
    try {
      const user = await A.init(); if (!user) return;
      $("admin-email").textContent = user.email;
      $("mz-gate").remove(); $("admin-shell").hidden = false; document.body.classList.remove("mz-booting");
      const h = location.hash.slice(1); if (["overview", "deposits", "withdrawals", "users", "settings"].includes(h)) switchView(h);
      renderAll(A.db);
    } catch (e) {
      $("mz-gate-text").innerHTML = `Gagal memuat panel admin: ${esc(e.message)}<br><a href="${CONFIG.PAGES.login}">Kembali ke login</a>`;
    }
  })();
})();
