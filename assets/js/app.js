/* MailZen app.html — SPA controller (dashboard, setor, riwayat, saldo, profil). */
(() => {
  const { rupiah, esc, toast, withLoading, fmtDateTime, CONFIG } = window.mz;
  const API = window.UserAPI;
  const $ = (id) => document.getElementById(id);
  const VIEWS = ["dashboard", "setor", "riwayat", "saldo", "profil"];
  const ICON = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    spin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.2-8.6"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  };

  // ================= Shared original dashboard navigation =================
  const show = (view) => {
    if (!VIEWS.includes(view)) view = "dashboard";
    document.querySelectorAll(".mzview").forEach((el) => (el.hidden = el.dataset.view !== view));
    document.querySelectorAll('#app-navigation .nav-item').forEach((n) => {
      const active = n.dataset.go === view;
      n.classList.toggle("active", active);
      if (active) n.setAttribute("aria-current", "page");
      else n.removeAttribute("aria-current");
    });
    document.title = "MailZen — " + { dashboard: "Dashboard", setor: "Stor Email", riwayat: "Riwayat", saldo: "Saldo & Penarikan", profil: "Profil" }[view];
    window.scrollTo({ top: 0 });
    if (view === "riwayat") showHistoryList();
  };
  const route = () => show((location.hash.replace(/^#\/?/, "") || "dashboard").split("?")[0]);
  window.addEventListener("hashchange", route);

  const go = (view) => { if (location.hash !== "#/" + view) location.hash = "#/" + view; else route(); };

  // Liquid indicator: tap menu or press-and-drag horizontally to switch views.
  (() => {
    const nav = document.getElementById("app-navigation");
    if (!nav) return;
    const indicator = nav.querySelector(".nav-liquid-indicator");
    const items = Array.from(nav.querySelectorAll(".nav-item"));
    const order = items.map((item) => item.dataset.go);
    let dragging = false, pointerId = null, startX = 0, currentIndex = 0, moved = false;
    const clamp = (n) => Math.max(0, Math.min(items.length - 1, n));
    const indexFromView = (view) => Math.max(0, order.indexOf(view));
    const setIndex = (index, immediate = false) => {
      currentIndex = clamp(index);
      const pct = currentIndex * 100;
      indicator.style.setProperty("--nav-index", `translateX(${pct}%)`);
    };
    // Use slot-relative translation; each slot is exactly one fifth of the nav.
    const sync = () => {
      const active = items.findIndex((item) => item.classList.contains("active"));
      setIndex(active < 0 ? indexFromView((location.hash.replace(/^#\/?/, "") || "dashboard").split("?")[0]) : active);
    };
    const setDragPosition = (clientX) => {
      const rect = nav.getBoundingClientRect();
      const innerLeft = rect.left + 13;
      const innerWidth = rect.width - 26;
      const slot = innerWidth / items.length;
      const idx = clamp(Math.floor((clientX - innerLeft) / slot));
      currentIndex = idx;
      indicator.style.setProperty("--nav-index", `translateX(${idx * 100}%)`);
    };
    nav.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (!event.target.closest(".nav-item")) return;
      dragging = true; moved = false; pointerId = event.pointerId; startX = event.clientX;
      nav.classList.add("is-dragging");
      nav.setPointerCapture?.(pointerId);
    });
    nav.addEventListener("pointermove", (event) => {
      if (!dragging || event.pointerId !== pointerId) return;
      if (Math.abs(event.clientX - startX) > 7) moved = true;
      if (moved) { event.preventDefault(); setDragPosition(event.clientX); }
    });
    const finish = (event) => {
      if (!dragging || (event && event.pointerId !== pointerId)) return;
      const wasMoved = moved;
      dragging = false; pointerId = null; nav.classList.remove("is-dragging");
      if (wasMoved) {
        const view = order[currentIndex];
        if (view) { closeService(); go(view); }
        suppressClick = true;
        window.setTimeout(() => { suppressClick = false; }, 80);
      } else sync();
    };
    let suppressClick = false;
    nav.addEventListener("pointerup", finish);
    nav.addEventListener("pointercancel", finish);
    nav.addEventListener("lostpointercapture", finish);
    nav.addEventListener("click", (event) => {
      if (suppressClick) { event.preventDefault(); event.stopPropagation(); }
    }, true);
    window.addEventListener("resize", sync, { passive: true });
    window.addEventListener("hashchange", () => window.requestAnimationFrame(sync));
    sync();
  })();

  // ================= Overlays (dashboard service sheet) =================
  const overlay = $("service-overlay");
  const openService = (title, html) => {
    $("service-title").textContent = title; $("service-content").innerHTML = html;
    overlay.classList.add("show"); overlay.setAttribute("aria-hidden", "false"); document.body.style.overflow = "hidden";
    if (overlay.closest(".mzview").hidden) overlay.closest(".mzview").hidden = false;
  };
  const closeService = () => { overlay.classList.remove("show"); overlay.setAttribute("aria-hidden", "true"); document.body.style.overflow = ""; };
  window.openComingSoon = (name) => openService(name, '<h3>Segera Hadir</h3><p>Layanan ini sedang disiapkan dan akan tersedia setelah dikonfigurasi oleh admin.</p><button class="service-back" type="button" data-action="close-service">Kembali ke Beranda</button>');
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeService(); });

  const settings = () => API.state.settings || {};
  const waLink = (num) => "https://wa.me/" + String(num).replace(/\D/g, "").replace(/^0/, "62");
  const tgLink = (u) => /^https?:/.test(u) ? u : "https://t.me/" + String(u).replace(/^@/, "");
  const openSupport = () => {
    const s = settings(); const links = [];
    if (s.whatsapp) links.push(`<a class="support-link" href="${esc(waLink(s.whatsapp))}" target="_blank" rel="noopener noreferrer">WhatsApp Support</a>`);
    if (s.telegram) links.push(`<a class="support-link" href="${esc(tgLink(s.telegram))}" target="_blank" rel="noopener noreferrer">Telegram Support</a>`);
    openService("Zen support", links.length ? `<p>Hubungi tim support MailZen melalui kanal resmi berikut.</p><div class="support-list">${links.join("")}</div>` : "<h3>Belum tersedia</h3><p>Kontak support belum diatur oleh admin.</p>");
  };
  const openChannel = () => {
    const url = settings().channel;
    if (!url) return toast("warning", "Saluran komunitas belum diatur admin.");
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const openRules = () => {
    const r = settings().rules || [];
    openService("Syarat & Ketentuan", r.length ? `<ol style="text-align:left;line-height:1.6;padding-left:20px">${r.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` : "<p>Belum ada ketentuan.</p>");
  };

  // ================= Global click delegation =================
  document.addEventListener("click", (e) => {
    const g = e.target.closest("[data-go]");
    if (g) { e.preventDefault(); closeService(); go(g.dataset.go); return; }
    const a = e.target.closest("[data-action]");
    if (!a) return;
    const act = a.dataset.action;
    if (act === "logout") return confirmLogout();
    if (act === "close-service") return closeService();
    if (act === "support") return openSupport();
    if (act === "channel") return openChannel();
    if (act === "rules") return openRules();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeService(); document.querySelectorAll(".overlay.open,.modal-backdrop.open").forEach((m) => m.classList.remove("open")); }
    if (e.key === "Enter" && e.target.matches('[role="button"][data-action]')) e.target.click();
  });
  const confirmLogout = () => { go("profil"); setTimeout(() => $("logout-modal").classList.add("open"), 60); };

  // ================= Dashboard =================
  let slides = [], slide = 0;
  const renderSlide = () => {
    const box = $("dash-announce");
    if (!slides.length) { box.hidden = true; return; }
    box.hidden = false; slide = (slide + slides.length) % slides.length;
    $("slide-title").classList.remove("skeleton");
    $("slide-title").textContent = slides[slide].title;
    $("slide-text").textContent = slides[slide].body;
    $("slide-count").textContent = `Slide ${slide + 1} dari ${slides.length}`;
    $("dots").innerHTML = slides.map((_, i) => `<button type="button" class="dot${i === slide ? " active" : ""}" data-slide="${i}" aria-label="Slide ${i + 1}"></button>`).join("");
  };
  $("prev").addEventListener("click", () => { slide--; renderSlide(); });
  $("next").addEventListener("click", () => { slide++; renderSlide(); });
  $("dots").addEventListener("click", (e) => { const d = e.target.closest("[data-slide]"); if (d) { slide = +d.dataset.slide; renderSlide(); } });
  let tStart = 0;
  $("dash-announce").addEventListener("touchstart", (e) => (tStart = e.changedTouches[0].screenX), { passive: true });
  $("dash-announce").addEventListener("touchend", (e) => { const d = e.changedTouches[0].screenX - tStart; if (Math.abs(d) > 45) { slide += d < 0 ? 1 : -1; renderSlide(); } }, { passive: true });

  const renderDashboard = () => {
    const st = API.state, p = st.profile, s = settings(), dv = API.derived();
    $("dash-hello").textContent = "Halo, " + (p.full_name || p.email.split("@")[0]);
    const bal = $("dash-balance"); bal.textContent = rupiah(p.balance); bal.classList.remove("skeleton");
    const rate = $("dash-rate"); rate.textContent = rupiah(s.rate); rate.classList.remove("skeleton");
    $("dash-acc").textContent = dv.accepted; $("dash-pend").textContent = dv.pending;
    if (dv.dailyLimit > 0) {
      $("dash-limit").textContent = `${dv.usedToday}/${dv.dailyLimit} · Sisa ${dv.remainingToday}`;
      $("dash-limit-bar").style.width = Math.min(100, (dv.usedToday / dv.dailyLimit) * 100) + "%";
    } else { $("dash-limit").textContent = `${dv.usedToday} hari ini · Tanpa batas`; $("dash-limit-bar").style.width = "0%"; }
    const key = JSON.stringify(st.announcements);
    if (key !== renderDashboard.lastAnn) { renderDashboard.lastAnn = key; slides = st.announcements; slide = Math.min(slide, Math.max(0, slides.length - 1)); renderSlide(); }
  };

  // ================= Setor =================
  let route_ = "PW", generateQty = 1;
  const pwRouteLabel = (s) => s.requiredPassword ? `Jalur Pw (PW wajib: ${s.requiredPassword})` : "Jalur Pw (Password wajib belum dikonfigurasi)";
  let generatedExpiryTimer = null;
  const renderGenerated = () => {
    const allRows = API.state.generatedGmails || [], password = settings().requiredPassword;
    const submissionByEmail = new Map((API.state.submissions || []).map((s) => [String(s.email || "").toLowerCase(), s]));
    const now = Date.now(), TWO_HOURS = 2 * 60 * 60 * 1000;
    const rows = allRows.filter((r) => {
      const sub = submissionByEmail.get(String(r.email || "").toLowerCase());
      const approvedAt = r.used_at || sub?.processedAt;
      const approved = sub?.statusKey === "approved" || r.status === "used";
      return !(approved && approvedAt && now - Date.parse(approvedAt) >= TWO_HOURS);
    });
    if (generatedExpiryTimer) clearTimeout(generatedExpiryTimer);
    const expiries = rows.map((r) => {
      const sub = submissionByEmail.get(String(r.email || "").toLowerCase());
      const approvedAt = r.used_at || sub?.processedAt;
      return (sub?.statusKey === "approved" || r.status === "used") && approvedAt ? Date.parse(approvedAt) + TWO_HOURS : Infinity;
    }).filter((t) => t > now && Number.isFinite(t));
    if (expiries.length) generatedExpiryTimer = setTimeout(renderGenerated, Math.max(250, Math.min(...expiries) - now + 100));
    $("required-password").textContent = password || "Belum dikonfigurasi"; $("required-password-inline").textContent = password || "Belum dikonfigurasi";
    $("generate-intro").hidden = !!rows.length; $("generated-card").hidden = !rows.length;
    $("generated-count").textContent = rows.length;
    $("unsubmitted-total").textContent = rows.filter((r) => r.status === "generated").length;
    $("generated-list").innerHTML = rows.map((r) => {
      const submission = submissionByEmail.get(String(r.email || "").toLowerCase());
      const statusKey = submission?.statusKey || (r.status === "used" ? "approved" : r.status);
      const unregist = statusKey === "rejected" && /unregist/i.test(submission?.reason || "");
      const labels = { generated: "Belum Disetor", submitted: "Submitted", pending: "Pending", approved: "Disetujui", rejected: "Ditolak", used: "Disetujui" };
      const label = unregist ? "Unregist" : (labels[statusKey] || statusKey);
      const stateClass = statusKey === "approved" ? "approved" : statusKey === "rejected" ? "rejected" : statusKey === "pending" || statusKey === "submitted" ? "pending" : "";
      return `<div class="generated-row"><button class="generated-email" type="button" data-copy-generated="${esc(r.email)}">${esc(r.email)}</button><span class="state-pill ${stateClass}${unregist ? " unregist" : ""}">${esc(label)}</span><button class="copy-one" type="button" data-copy-generated="${esc(r.email)}" aria-label="Salin ${esc(r.email)}">${ICON.copy}</button><button class="delete-row" type="button" data-delete-generated="${esc(r.id)}" aria-label="Hapus ${esc(r.email)}">${ICON.trash}</button></div>`;
    }).join("");
  };
  const parseEmails = () => [...new Set($("gmail-list").value.split(/[\r\n,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const updateSendState = () => {
    const s = settings(), dv = API.derived(), list = parseEmails(); $("line-count").textContent = list.length;
    const overBatch = list.length > s.batchLimit, overDaily = list.length > dv.remainingToday;
    $("setor-limit").textContent = overBatch ? `Maks ${s.batchLimit}/pengajuan` : overDaily ? `Sisa limit hari ini ${dv.remainingToday}` : `Maks ${s.batchLimit}/pengajuan`;
    const ok = s.depositOpen && route_ === "PW" && list.length > 0 && !overBatch && !overDaily; $("send-btn").disabled = !ok; $("send-btn").style.opacity = ok ? 1 : 0.55;
  };
  const renderSetor = () => { renderGenerated(); const s = settings(), dv = API.derived(); $("setor-closed").hidden = s.depositOpen; $("setor-closed-reason").textContent = s.depositClosedReason || "Layanan setor sedang ditutup oleh admin."; $("gmail-list").disabled = !s.depositOpen; $("gmail-list").placeholder = s.depositOpen ? "contoh@gmail.com\ncontoh2@gmail.com" : "Layanan setor sedang ditutup"; $("price-pw").textContent = "Harga: " + rupiah(s.rate); $("price-captcha").textContent = "Harga: " + rupiah(s.captchaRate); $("type-captcha").disabled = !s.captchaOpen; $("captcha-off").hidden = s.captchaOpen; if (!s.captchaOpen && route_ === "CAPTCHA") route_ = "PW"; $("type-pw").classList.toggle("active", route_ === "PW"); $("type-captcha").classList.toggle("active", route_ === "CAPTCHA"); $("pw-route-label").textContent = pwRouteLabel(s); $("setor-info").firstChild.textContent = `${route_ === "PW" ? pwRouteLabel(s) : "CAPTCHA"} : ${rupiah(route_ === "PW" ? s.rate : s.captchaRate)} per email jika di-ACC`; $("setor-estimate").textContent = s.reviewEstimate; $("rules-list").innerHTML = (s.rules.length ? s.rules : ["Belum ada rules dari admin."]).map((r, i) => `<div class="rule"><span class="num">${i + 1}</span><div><span>${esc(r)}</span></div></div>`).join(""); updateSendState(); };
  [$('type-pw'), $('type-captcha')].forEach((b) => b.addEventListener('click', () => { if (!b.disabled) { route_ = b.dataset.route; renderSetor(); } }));
  $("gmail-list").addEventListener("input", updateSendState); $("open-rules").addEventListener("click", () => $("rules-overlay").classList.add("open"));
  const openGenerator = () => { generateQty = 1; $("custom-qty").value = ""; $("generate-submit").textContent = "Generate 1"; document.querySelectorAll("#generate-qty .qty").forEach((b) => b.classList.toggle("selected", b.dataset.qty === "1")); $("generate-overlay").classList.add("open"); };
  $("open-generate").addEventListener("click", openGenerator); $("generate-again").addEventListener("click", openGenerator);
  document.querySelectorAll("#generate-qty [data-qty]").forEach((b) => b.addEventListener("click", () => { generateQty = Number(b.dataset.qty); $("custom-qty").value = ""; $("generate-submit").textContent = `Generate ${generateQty}`; document.querySelectorAll("#generate-qty .qty").forEach((x) => x.classList.toggle("selected", x === b)); }));
  $("custom-qty").addEventListener("input", () => { const n = Number($("custom-qty").value); document.querySelectorAll("#generate-qty .qty").forEach((b) => b.classList.remove("selected")); $("generate-submit").textContent = Number.isInteger(n) && n >= 1 && n <= 50 ? `Generate ${n}` : "Jumlah harus 1–50"; });
  $("generate-submit").addEventListener("click", (e) => withLoading(e.currentTarget, "Mengambil…", async () => { const raw = $("custom-qty").value, n = raw === "" ? generateQty : Number(raw); if (!Number.isInteger(n) || n < 1 || n > 50) return toast("warning", "Jumlah harus 1–50."); try { await API.generateGmails(n); $("generate-overlay").classList.remove("open"); renderGenerated(); toast("success", `${n} Gmail berhasil digenerate.`); } catch (err) { toast("error", "Generate Gmail gagal: " + err.message); } }));
  document.querySelectorAll("#view-setor [data-close]").forEach((b) => b.addEventListener("click", () => $(b.dataset.close).classList.remove("open"))); $("rules-overlay").addEventListener("click", (e) => { if (e.target.id === "rules-overlay") e.target.classList.remove("open"); }); $("generate-overlay").addEventListener("click", (e) => { if (e.target.id === "generate-overlay") e.target.classList.remove("open"); });
  const copyText = async (text, msg) => { if (!text) return; try { await navigator.clipboard.writeText(text); toast("success", msg); } catch { toast("error", "Gagal menyalin."); } };
  $("copy-password").addEventListener("click", () => copyText(settings().requiredPassword, "Password disalin."));
  $("generated-list").addEventListener("click", (e) => {
    const del = e.target.closest("[data-delete-generated]");
    if (del) {
      e.preventDefault(); e.stopPropagation();
      return withLoading(del, "", async () => {
        try { await API.releaseGeneratedGmail(del.dataset.deleteGenerated); toast("success", "Gmail dibersihkan dari halaman user dan statusnya tersimpan."); }
        catch (err) { toast("error", "Gagal menghapus Gmail: " + err.message); }
      });
    }
    const b = e.target.closest("[data-copy-generated]"); if (b) copyText(b.dataset.copyGenerated, "Gmail disalin.");
  });
  $("copy-all").addEventListener("click", () => copyText((API.state.generatedGmails || []).map((x) => x.email).join("\n"), "Semua Gmail disalin.")); $("copy-unsubmitted").addEventListener("click", () => copyText((API.state.generatedGmails || []).filter((x) => x.status === "generated").map((x) => x.email).join("\n"), "Gmail belum disetor disalin."));
  $("send-btn").addEventListener("click", (e) => withLoading(e.currentTarget, "Mengirim…", async () => { const emails = parseEmails(), bad = emails.filter((x) => !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(x)); if (route_ !== "PW") return toast("error", `Setoran hanya dapat dikirim melalui ${pwRouteLabel(settings())}.`); if (bad.length) return toast("error", "Format email tidak valid: " + bad.slice(0, 3).join(", ")); try { const res = await API.submitEmails(emails, route_); $("gmail-list").value = ""; toast("success", `${res.count} email terkirim (${res.trx_code}). Menunggu pemeriksaan admin.`); } catch (err) { toast("error", "Gagal mengirim setoran: " + err.message); } }).finally(updateSendState));

  // ================= Riwayat =================
  let hStatus = "Semua", hPeriod = "Semua", hSelected = null;
  const inPeriod = (r) => {
    if (hPeriod === "Semua") return true;
    const days = { "Hari ini": 0, "7 Hari": 6, "30 Hari": 29 }[hPeriod];
    const from = new Date(Date.now() - days * 864e5); return r.isoDate >= window.mz.wibDate(from);
  };
  const renderHistory = () => {
    const recs = API.state.submissions;
    const c = { Pending: 0, Diterima: 0, Ditolak: 0 }; recs.forEach((r) => (c[r.status] = (c[r.status] || 0) + 1));
    document.querySelectorAll("#status-tabs .tab").forEach((b) => { const s = b.dataset.status; b.classList.toggle("active", s === hStatus); b.textContent = s === "Semua" ? "Semua" : `${s} (${c[s] || 0})`; });
    document.querySelectorAll("#period-tabs .tab").forEach((b) => b.classList.toggle("active", b.dataset.period === hPeriod));
    const q = $("search-input").value.trim().toLowerCase(), rt = $("route-filter").value, date = $("date-filter").value;
    const rows = recs.filter((r) => (hStatus === "Semua" || r.status === hStatus) && (!q || r.email.includes(q) || r.trx.toLowerCase().includes(q)) && (rt === "Semua" || r.route.toLowerCase() === rt.toLowerCase()) && (!date || r.isoDate === date) && inPeriod(r));
    $("results-heading").textContent = hStatus === "Semua" ? "Riwayat Setoran" : `${hStatus} (${rows.length})`;
    const empty = rows.length === 0;
    $("empty-state").hidden = !empty; $("record-list").hidden = empty;
    $("empty-title").textContent = recs.length ? "Tidak ada hasil" : "Belum ada setoran";
    $("empty-text").textContent = recs.length ? "Ubah filter atau kata kunci pencarian." : "Pengajuan kamu akan muncul di sini.";
    $("record-list").innerHTML = rows.slice(0, 300).map((r) => {
      const cls = r.statusKey === "approved" ? "approved" : r.statusKey === "rejected" ? "rejected" : "pending";
      return `<article class="record"><div class="record-main"><div class="record-email">${esc(r.email)}</div><div class="record-meta">Stor: ${esc(fmtDateTime(r.createdAt))}<br>Verifikasi: ${r.processedAt ? esc(fmtDateTime(r.processedAt)) : "Menunggu proses"}</div></div><div class="record-side"><span class="status ${cls}">${r.statusKey === "approved" ? ICON.check : r.statusKey === "rejected" ? ICON.x : ICON.clock}<span>${r.status}</span></span><button class="process-link" type="button" data-detail="${r.id}">Lihat Proses <span>›</span></button></div></article>`;
    }).join("");
    if (hSelected) openDetail(hSelected, true);
  };
  const timeline = (r) => {
    const sent = { title: "Setoran Dikirim", desc: `Email dikirim ke sistem · ${fmtDateTime(r.createdAt)}`, state: "done" };
    if (r.statusKey === "approved") return [sent, { title: "Pending", desc: "Pengajuan selesai diperiksa.", state: "done" }, { title: "Disetujui", desc: `Reward ${rupiah(r.reward)} masuk ke saldo · ${fmtDateTime(r.processedAt)}`, state: "done" }];
    if (r.statusKey === "rejected") return [sent, { title: "Pending", desc: "Pengajuan telah diperiksa.", state: "done" }, { title: "Ditolak", desc: r.reason || "Pengajuan belum dapat disetujui.", state: "rejected" }];
    return [sent, { title: "Pending", desc: "Email menunggu pemeriksaan admin.", state: "current" }, { title: "Disetujui / Ditolak", desc: "Menunggu hasil konfirmasi admin.", state: "waiting" }];
  };
  const openDetail = (id, silent) => {
    const r = API.state.submissions.find((x) => x.id === id); if (!r) return showHistoryList();
    hSelected = id;
    $("detail-email").textContent = r.email; $("detail-route").textContent = r.route === "PW" ? "Jalur Standar" : r.route;
    $("detail-date").textContent = fmtDateTime(r.createdAt); $("detail-trx").textContent = r.trx;
    $("detail-reward").textContent = r.statusKey === "approved" ? rupiah(r.reward) : r.statusKey === "pending" ? `${rupiah(r.rate)} (jika disetujui)` : "Rp 0";
    const ds = $("detail-status"); ds.textContent = r.status; ds.className = "detail-status " + (r.statusKey === "approved" ? "approved" : r.statusKey === "rejected" ? "rejected" : "");
    $("timeline-steps").innerHTML = timeline(r).map((s) => `<div class="step ${s.state}"><div class="step-icon">${s.state === "done" ? ICON.check : s.state === "current" ? ICON.spin : s.state === "rejected" ? ICON.x : ICON.clock}</div><div class="step-content"><div class="step-title">${esc(s.title)}</div><div class="step-desc">${esc(s.desc)}</div></div></div>`).join("");
    $("history-view").classList.remove("active"); $("detail-view").classList.add("active");
    if (!silent) window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const showHistoryList = () => { hSelected = null; $("detail-view").classList.remove("active"); $("history-view").classList.add("active"); };
  $("back-button").addEventListener("click", () => { if (hSelected) showHistoryList(); else go("dashboard"); });
  $("record-list").addEventListener("click", (e) => { const b = e.target.closest("[data-detail]"); if (b) openDetail(b.dataset.detail); });
  document.querySelectorAll("#status-tabs .tab").forEach((b) => b.addEventListener("click", () => { hStatus = b.dataset.status; renderHistory(); }));
  document.querySelectorAll("#period-tabs .tab").forEach((b) => b.addEventListener("click", () => { hPeriod = b.dataset.period; renderHistory(); }));
  ["search-input", "route-filter", "date-filter"].forEach((id) => $(id).addEventListener(id === "search-input" ? "input" : "change", renderHistory));

  // ================= Saldo =================
  const amountEl = $("withdraw-amount");
  const walletReady = () => { const p = API.state.profile; return !!(p.wallet_provider && p.wallet_number && p.wallet_owner); };
  const updateBreakdown = () => {
    const s = settings(), p = API.state.profile;
    const amount = Math.max(0, Math.floor(Number(amountEl.value) || 0));
    const valid = amount >= s.minWithdrawal && amount > s.fee && amount <= Number(p.balance);
    const net = valid ? amount - s.fee : 0;
    $("deducted-amount").textContent = rupiah(valid ? amount : 0); $("received-amount").textContent = rupiah(net);
    $("admin-fee").textContent = rupiah(s.fee);
    $("withdraw-open").disabled = !(valid && s.withdrawOpen && walletReady());
    $("wd-hint").textContent = !s.withdrawOpen ? "Penarikan sedang ditutup admin." : !walletReady() ? "Lengkapi data e-wallet terlebih dahulu." : amount > Number(p.balance) ? "Saldo tidak mencukupi." : `Minimal ${rupiah(s.minWithdrawal)} · Saldo ${rupiah(p.balance)}`;
    $("confirm-amount").textContent = rupiah(amount); $("confirm-fee").textContent = rupiah(s.fee); $("confirm-net").textContent = rupiah(net);
  };
  const renderSaldo = () => {
    const s = settings(), p = API.state.profile, dv = API.derived();
    const bal = $("saldo-balance"); bal.textContent = rupiah(p.balance); bal.classList.remove("skeleton");
    $("saldo-pending").textContent = rupiah(dv.pendingWithdrawal);
    $("wd-status").textContent = s.withdrawOpen ? "Dibuka" : "Ditutup";
    amountEl.disabled = !s.withdrawOpen;
    if (document.activeElement?.closest("#wallet-form") == null) {
      $("wallet-provider").value = p.wallet_provider || ""; $("wallet-number").value = p.wallet_number || ""; $("wallet-owner").value = p.wallet_owner || "";
    }
    $("wallet-state").textContent = walletReady() ? "Tersimpan" : "Belum diatur";
    $("confirm-ewallet").textContent = p.wallet_provider || "Belum diatur"; $("confirm-nopay").textContent = p.wallet_number || "Belum diatur"; $("confirm-owner").textContent = p.wallet_owner || "Belum diatur";
    const wds = API.state.withdrawals;
    $("wd-list").innerHTML = wds.length ? wds.map((w) => `<div class="mz-row"><div><strong>${rupiah(w.amount)} → ${esc(w.provider)}</strong><small>${esc(w.trx)} · ${esc(fmtDateTime(w.createdAt))}<br>Fee ${rupiah(w.fee)} · Diterima ${rupiah(w.net)}${w.reason ? `<br>Alasan: ${esc(w.reason)}${w.refunded ? " · saldo dikembalikan" : ""}` : ""}</small></div><span class="mz-badge ${w.statusKey}">${esc(w.status)}</span></div>`).join("")
      : '<div class="empty"><strong>Belum ada penarikan</strong><span>Riwayat penarikan akan muncul di sini</span></div>';
    updateBreakdown();
  };
  amountEl.addEventListener("input", updateBreakdown);
  $("wallet-form").addEventListener("submit", (e) => { e.preventDefault(); withLoading($("wallet-save"), "Menyimpan…", async () => {
    const number = $("wallet-number").value.replace(/\D/g, "");
    if (!$("wallet-provider").value || !/^08[0-9]+$/.test(number) || !$("wallet-owner").value.trim()) return toast("warning", "Nomor wajib diawali 08 dan hanya berisi angka.");
    try { await API.updateProfile({ wallet_provider: $("wallet-provider").value, wallet_number: number, wallet_owner: $("wallet-owner").value.trim() }); toast("success", "Data e-wallet tersimpan."); renderSaldo(); }
    catch (err) { toast("error", "Gagal menyimpan e-wallet: " + err.message); }
  }); });
  const wdModal = $("withdraw-modal");
  const closeWd = () => wdModal.classList.remove("open");
  $("withdraw-open").addEventListener("click", () => { updateBreakdown(); if (!$("withdraw-open").disabled) wdModal.classList.add("open"); });
  $("modal-close").addEventListener("click", closeWd); $("modal-cancel").addEventListener("click", closeWd);
  wdModal.addEventListener("click", (e) => { if (e.target === wdModal) closeWd(); });
  $("modal-confirm").addEventListener("click", (e) => withLoading(e.currentTarget, "Memproses…", async () => {
    try {
      const w = await API.requestWithdrawal(Number(amountEl.value));
      closeWd(); amountEl.value = ""; updateBreakdown();
      toast("success", `Penarikan ${w.trx_code} diajukan. Saldo sudah direservasi.`);
    } catch (err) { toast("error", "Penarikan gagal: " + err.message); }
  }));

  // ================= Profil =================
  const defaultAvatar = $("avatar").innerHTML;
  const renderProfil = () => {
    const p = API.state.profile, dv = API.derived();
    const name = $("profile-name"); name.textContent = p.full_name || "Pengguna MailZen"; name.classList.remove("skeleton");
    $("profile-email").textContent = p.email; $("field-email").textContent = p.email;
    $("profile-uid").textContent = p.id;
    $("profile-wallet").textContent = p.wallet_provider ? `${p.wallet_provider} · ${p.wallet_number} · ${p.wallet_owner}` : "-";
    $("profile-role").textContent = API.state.role === "admin" ? "Admin" : "User";
    $("profile-joined").textContent = fmtDateTime(p.created_at);
    $("profile-password-changed").textContent = p.password_changed_at ? fmtDateTime(p.password_changed_at) : "Belum pernah";
    $("stat-total").textContent = dv.total; $("stat-approved").textContent = dv.accepted; $("stat-rejected").textContent = dv.rejected; $("stat-pending").textContent = dv.pending;
    if (p.avatar_url) { if ($("avatar").dataset.src !== p.avatar_url) { $("avatar").dataset.src = p.avatar_url; API.avatarUrl(p.avatar_url).then((u) => { if (u && $("avatar").dataset.src === p.avatar_url) $("avatar").innerHTML = `<img src="${esc(u)}" alt="Foto profil" style="width:100%;height:100%;object-fit:cover">`; }); } }
    else if ($("avatar").dataset.src) { $("avatar").innerHTML = defaultAvatar; $("avatar").dataset.src = ""; }
    $("remove-photo").disabled = !p.avatar_url;
  };
  const openM = (id) => $(id).classList.add("open"), closeM = (id) => $(id).classList.remove("open");
  document.querySelectorAll("#view-profil [data-close]").forEach((b) => b.addEventListener("click", () => closeM(b.dataset.close)));
  document.querySelectorAll("#view-profil .modal-backdrop").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m) closeM(m.id); }));
  $("choose-photo").onclick = $("change-photo").onclick = () => $("photo-input").click();
  $("photo-input").addEventListener("change", () => withLoading($("change-photo"), "Mengunggah…", async () => {
    const f = $("photo-input").files?.[0]; if (!f) return;
    try { await API.uploadAvatar(f); toast("success", "Foto profil diperbarui."); renderProfil(); }
    catch (err) { toast("error", "Gagal mengunggah foto: " + err.message); }
    finally { $("photo-input").value = ""; }
  }));
  $("remove-photo").addEventListener("click", (e) => withLoading(e.currentTarget, "Menghapus…", async () => {
    try { await API.removeAvatar(); toast("success", "Foto kembali ke avatar default."); renderProfil(); } catch (err) { toast("error", err.message); }
  }));
  $("open-name").addEventListener("click", () => { $("new-name").value = API.state.profile.full_name || ""; openM("name-modal"); setTimeout(() => $("new-name").focus(), 50); });
  $("name-form").addEventListener("submit", (e) => { e.preventDefault(); const btn = e.submitter; withLoading(btn, "Menyimpan…", async () => {
    try { await API.updateProfile({ full_name: $("new-name").value.trim().slice(0, 80) }); closeM("name-modal"); toast("success", "Nama diperbarui."); render(); } catch (err) { toast("error", "Gagal menyimpan nama: " + err.message); }
  }); });
  $("open-password").addEventListener("click", () => openM("password-modal"));
  $("password-form").addEventListener("submit", (e) => {
    e.preventDefault(); const btn = e.submitter;
    const a = $("new-password").value, b = $("confirm-password").value;
    if (a.length < 8) { $("new-password").setCustomValidity("Minimal 8 karakter."); $("new-password").reportValidity(); return; }
    $("new-password").setCustomValidity("");
    if (a !== b) { $("confirm-password").setCustomValidity("Konfirmasi kata sandi tidak sama."); $("confirm-password").reportValidity(); return; }
    $("confirm-password").setCustomValidity("");
    withLoading(btn, "Menyimpan…", async () => {
      try { await API.changePassword($("old-password").value, a); closeM("password-modal"); $("password-form").reset(); toast("success", "Kata sandi berhasil diubah."); }
      catch (err) { toast("error", "Gagal mengganti kata sandi: " + err.message); }
    });
  });
  $("confirm-password").addEventListener("input", () => $("confirm-password").setCustomValidity(""));
  $("logout").addEventListener("click", () => openM("logout-modal"));
  $("confirm-logout").addEventListener("click", (e) => withLoading(e.currentTarget, "Keluar…", () => API.logout()));

  // ================= Render loop =================
  const render = () => {
    if (!API.state.loaded) return;
    renderDashboard(); renderSetor(); renderHistory(); renderSaldo(); renderProfil();
  };
  window.addEventListener("mz:state", (e) => {
    if (e.detail.error && !e.detail.loaded) {
      document.body.classList.remove("mz-booting");
      $("view-dashboard").insertAdjacentHTML("afterbegin", `<div class="mz-error" role="alert">Gagal memuat data: ${esc(e.detail.error.message)}<br><button type="button" onclick="location.reload()">Coba lagi</button></div>`);
      return;
    }
    render();
  });

  (async () => {
    route();
    try { const ok = await API.init(); if (!ok) return; render(); }
    catch (err) { toast("error", "Gagal memuat MailZen: " + err.message); }
    finally { document.body.classList.remove("mz-booting"); }
    const sp = new URLSearchParams(location.search);
    if (sp.get("denied")) toast("error", "Halaman admin hanya untuk akun admin.");
  })();
})();
