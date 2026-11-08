/* MailZen Cloud Auth OTP input rules. Code generation remains in Cloud Auth. */
(() => {
  window.MailZenOTP = {
    length: 6,
    clean: (value) => String(value).replace(/\D/g, "").slice(0, 6),
    valid: (value) => /^\d{6}$/.test(value),
  };
})();