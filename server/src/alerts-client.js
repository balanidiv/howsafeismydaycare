// This file is served only on account pages. No checkout URL or customer data
// is read from the browser to decide whether an account has paid.
(async function () {
  const signOut = document.querySelector("[data-signing-out]");
  const signedOut = document.querySelector("[data-signed-out]");
  const pending = document.querySelector("[data-checking-payment]");
  const status = document.querySelector("[data-session-status]");
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const paymentHelp = "Payment confirmation is taking longer than usual. Check back in a few minutes. If you were charged, contact support before trying again.";

  function announce(message) {
    if (status) {
      status.hidden = false;
      status.textContent = message;
    }
  }
  // Keep bookmarked Plus links pointed at billing without a second sign-in button.
  const login = document.querySelector("[data-plan-href]");
  if (login) {
    const regular = login.href;
    const syncLogin = () => { login.href = location.hash === "#plan" ? login.dataset.planHref : regular; };
    syncLogin();
    window.addEventListener("hashchange", syncLogin);
  }
  const clerk = window.Clerk;
  try {
    await clerk.load();
    if (signOut) {
      if (clerk.session) await clerk.signOut({ redirectUrl: location.origin + "/" });
      else location.replace("/");
      return;
    }
    if (!clerk.session) {
      if (pending) pending.textContent = "Sign in with the Google account you used at checkout to check your payment. If you were charged, do not pay again.";
      return;
    }

    // Clerk refreshes its short-lived same-origin cookie in the background.
    // A tab returning from Google may have outrun the signed identity events.
    if (signedOut || pending) {
      if (signedOut) announce("Finishing sign-in…");
      await clerk.session.getToken({ skipCache: true });
      for (const delay of [0, 500, 1000, 1500, 2500, 3500, 5000, 7000]) {
        if (delay) await wait(delay);
        const response = await fetch("/alerts/session", { cache: "no-store" });
        if (!response.ok) continue;
        const session = await response.json();
        if ((signedOut && session.signedIn) || (pending && session.paid)) {
          location.reload();
          return;
        }
      }
      if (signedOut) {
        announce("We couldn’t verify this Google account. Try signing out and back in, or contact support.");
        document.querySelector("[data-switch-account]").hidden = false;
      }
      if (pending) pending.textContent = paymentHelp;
    }
  } catch {
    if (signOut) announce("We closed your session on this site. To finish signing out, reload this page with cookies enabled.");
    else if (pending) pending.textContent = paymentHelp;
    else if (signedOut) announce("Google sign-in couldn’t load. Allow cookies for this site and try again.");
  }
})();
