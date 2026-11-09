/* MailZen login.html — Supabase Auth: register, OTP email, login, reset, redirect by role. */
(() => {
  const { sb, toast, withLoading, CONFIG, getRole } = window.mz;
  const $ = (id) => document.getElementById(id);
  let pendingEmail = null, cooldown = null, recovering = false;

  const showNotice = (message, type) => { $("notice").textContent = message; $("notice").className = "notice show " + type; };
  window.showNotice = showNotice;
  const setMode = (mode) => {
    const map = { login: ["Selamat datang kembali", "Masuk ke akun MailZen untuk melanjutkan aktivitasmu."], register: ["Buat akun MailZen", "Daftar akun baru dan mulai gunakan layanan MailZen."], recovery: ["Atur kata sandi baru", "Masukkan kata sandi baru untuk akun MailZen kamu."] };
    $("loginForm").classList.toggle("active", mode === "login");
    $("registerForm").classList.toggle("active", mode === "register");
    $("recoveryForm").classList.toggle("active", mode === "recovery");
    $("loginTab").classList.toggle("active", mode === "login");
    $("registerTab").classList.toggle("active", mode === "register");
    document.querySelector(".tabs").hidden = mode === "recovery";
    $("headingTitle").textContent = map[mode][0]; $("headingDesc").textContent = map[mode][1];
    $("notice").className = "notice";
  };
  window.switchMode = setMode;
  window.togglePassword = (id, button) => {
    const input = $(id); input.type = input.type === "password" ? "text" : "password";
    button.setAttribute("aria-label", input.type === "password" ? "Tampilkan kata sandi" : "Sembunyikan kata sandi");
  };
  document.querySelectorAll(".toggle-pass").forEach((b) => b.setAttribute("aria-label", "Tampilkan kata sandi"));

  const redirectByRole = async () => {
    const { data } = await sb.auth.getUser();
    if (!data?.user) return;
    const { data: prof } = await sb.from("profiles").select("is_blocked").eq("id", data.user.id).single();
    if (prof?.is_blocked) { await sb.auth.signOut(); showNotice("Akun kamu diblokir admin. Hubungi support.", "error"); return; }
    const role = await getRole().catch(() => "user");
    window.location.replace(role === "admin" ? CONFIG.PAGES.admin : CONFIG.PAGES.app);
  };

  // ---------- OTP overlay ----------
  const otpMsg = (m, t = "error") => { $("otpMessage").textContent = m; $("otpMessage").className = "otp-message show " + t; };
  const openOTP = (email) => { pendingEmail = email; $("otpEmail").textContent = email; $("otpCode").value = ""; $("otpMessage").className = "otp-message"; $("otpOverlay").classList.add("show"); setTimeout(() => $("otpCode").focus(), 100); };
  window.closeOTP = () => $("otpOverlay").classList.remove("show");
  const startCooldown = () => {
    clearInterval(cooldown); let sec = 60; const b = $("otpResend"); b.disabled = true; b.textContent = `Kirim ulang dalam ${sec} detik`;
    cooldown = setInterval(() => { sec--; if (sec <= 0) { clearInterval(cooldown); b.disabled = false; b.textContent = "Kirim ulang kode"; return; } b.textContent = `Kirim ulang dalam ${sec} detik`; }, 1000);
  };
  window.resendOTP = async () => {
    if (!pendingEmail) return;
    const { error } = await sb.auth.resend({ type: "signup", email: pendingEmail, options: { emailRedirectTo: location.origin + CONFIG.PAGES.app + "?registered=1" } });
    if (error) return otpMsg("Gagal mengirim ulang: " + window.mz.friendly(error));
    otpMsg("Kode baru sudah dikirim. Cek inbox/spam.", "success"); startCooldown();
  };
  $("otpCode").addEventListener("input", function () { this.value = window.MailZenOTP.clean(this.value); });
  $("otpOverlay").addEventListener("click", function (e) { if (e.target === this) closeOTP(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeOTP(); });
  $("otpForm").addEventListener("submit", (e) => {
    e.preventDefault(); const code = $("otpCode").value;
    if (!pendingEmail || !window.MailZenOTP.valid(code)) return otpMsg("Masukkan kode OTP 6 digit dari email.");
    withLoading($("otpBtn"), "Memverifikasi…", async () => {
      const { error } = await sb.auth.verifyOtp({ email: pendingEmail, token: code, type: "signup" });
      if (error) return otpMsg("Kode salah atau kedaluwarsa. " + window.mz.friendly(error));
      otpMsg("Email terverifikasi! Mengalihkan…", "success");
      await redirectByRole();
    });
  });

  // ---------- Register ----------
  $("registerForm").addEventListener("submit", function (e) {
    e.preventDefault(); if (!this.reportValidity()) return;
    const email = $("registerEmail").value.trim().toLowerCase(), password = $("registerPassword").value;
    if (password.length < 8) return showNotice("Kata sandi minimal 8 karakter.", "error");
    if (password !== $("registerConfirm").value) return showNotice("Konfirmasi kata sandi belum cocok.", "error");
    if (!$("agreeTerms").checked) return showNotice("Centang persetujuan terlebih dahulu.", "error");
    withLoading($("registerBtn"), "Mendaftarkan…", async () => {
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: $("registerName").value.trim().slice(0, 80) }, emailRedirectTo: location.origin + CONFIG.PAGES.app + "?registered=1" } });
      if (error) return showNotice("Pendaftaran gagal: " + window.mz.friendly(error), "error");
      if (data.session) return redirectByRole(); // auto-confirm aktif
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) return showNotice("Email sudah terdaftar. Silakan masuk.", "error");
      showNotice("Kode verifikasi dikirim ke email kamu.", "success");
      openOTP(email); startCooldown();
    });
  });

  // ---------- Login ----------
  $("loginForm").addEventListener("submit", function (e) {
    e.preventDefault(); if (!this.reportValidity()) return;
    withLoading($("loginBtn"), "Masuk…", async () => {
      const email = $("loginEmail").value.trim().toLowerCase();
      const { error } = await sb.auth.signInWithPassword({ email, password: $("loginPassword").value });
      if (error) {
        if (/confirm/i.test(error.message)) { showNotice("Email belum diverifikasi. Masukkan kode dari email.", "error"); await sb.auth.resend({ type: "signup", email }).catch(() => {}); openOTP(email); startCooldown(); return; }
        return showNotice("Gagal masuk: email atau kata sandi salah.", "error");
      }
      showNotice("Berhasil masuk. Mengalihkan…", "success");
      await redirectByRole();
    });
  });

  // ---------- Forgot / recovery ----------
  window.forgotPassword = async () => {
    const email = $("loginEmail").value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { showNotice("Isi email di kolom Email, lalu tekan Lupa kata sandi.", "error"); $("loginEmail").focus(); return; }
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + CONFIG.PAGES.login + "?mode=recovery" });
    if (error) return showNotice("Gagal mengirim email pemulihan: " + window.mz.friendly(error), "error");
    showNotice("Link atur ulang kata sandi telah dikirim ke email kamu.", "success");
  };
  $("recoveryForm").addEventListener("submit", function (e) {
    e.preventDefault(); if (!this.reportValidity()) return;
    const a = $("recoveryPassword").value;
    if (a !== $("recoveryConfirm").value) return showNotice("Konfirmasi kata sandi belum cocok.", "error");
    withLoading($("recoveryBtn"), "Menyimpan…", async () => {
      const { error } = await sb.auth.updateUser({ password: a });
      if (error) return showNotice("Gagal menyimpan: " + window.mz.friendly(error), "error");
      const { data } = await sb.auth.getUser();
      if (data?.user) await sb.from("profiles").update({ password_changed_at: new Date().toISOString() }).eq("id", data.user.id);
      recovering = false; showNotice("Kata sandi diperbarui. Mengalihkan…", "success");
      await redirectByRole();
    });
  });

  // ---------- Boot ----------
  const params = new URLSearchParams(location.search);
  const isRecovery = params.get("mode") === "recovery" || /type=recovery/.test(location.hash);
  if (params.get("blocked")) showNotice("Akun kamu diblokir admin. Hubungi support.", "error");
  if (params.get("denied")) showNotice("Halaman admin hanya untuk akun admin.", "error");
  sb.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") { recovering = true; setMode("recovery"); }
  });
  if (isRecovery) { recovering = true; setMode("recovery"); }
  else {
    sb.auth.getSession().then(({ data }) => { if (data.session && !recovering && !params.get("blocked") && !params.get("denied")) redirectByRole(); });
  }
})();
