(function() {
  "use strict";
  let deferredPrompt = null;
  function isStandalone() {
    return window.matchMedia && (window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: minimal-ui)").matches) || window.navigator.standalone === true;
  }
  function isIos() {
    const ua = navigator.userAgent || "";
    return (/iPad|iPhone|iPod/.test(ua) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
  }
  function injectStyles() {
    if (document.getElementById("sp-pwa-styles")) return;
    const style = document.createElement("style");
    style.id = "sp-pwa-styles";
    style.textContent = "\n      .pwa-actions-wrap{display:flex;align-items:center;gap:6px;flex-wrap:wrap}\n      .pwa-action-btn{border:1px solid #3c4a60;border-radius:999px;min-height:38px;padding:7px 12px;font-size:12.5px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;touch-action:manipulation;white-space:nowrap;width:auto!important}\n      .pwa-install-btn{background:#0e67be;color:#fff;border-color:#2980d9}\n      .pwa-install-btn.installed{background:#1d3b2b;color:#6ef0a6;border-color:#2d6f4b}\n      .pwa-share-btn{background:#242e3d;color:#f7f7f7}\n      .pwa-thanks-btn{background:linear-gradient(135deg,#3a2e12,#261e0b);color:#f0c52e;border-color:#806620}\n      .sp-pwa-backdrop{position:fixed;top:0;right:0;bottom:0;left:0;background:rgba(6,10,16,.78);display:flex;align-items:center;justify-content:center;padding:16px;z-index:9999}\n      .sp-pwa-backdrop.hidden{display:none!important}\n      .sp-pwa-dialog{width:100%;max-width:440px;background:#161d28;border:1px solid #3a414d;border-radius:15px;padding:18px;color:#f7f7f7;box-shadow:0 20px 50px rgba(0,0,0,.6)}\n      .sp-pwa-row{display:flex;gap:8px;align-items:center;margin-top:10px}\n      .sp-pwa-row input{flex:1;min-width:0;padding:10px;border-radius:8px;border:1px solid #596170;background:#11151b;color:#fff;font:13px ui-monospace,Consolas,monospace;min-height:42px}\n      .sp-pwa-btn{border:0;border-radius:9px;padding:10px 14px;min-height:42px;background:#f0c52e;color:#111;font-weight:750;font-size:13.5px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;width:auto!important}\n      .sp-pwa-btn.sec{background:#323c4c;color:#fff}\n      .sp-pwa-btn.wa{background:#25D366;color:#0b2413}\n      .sp-pwa-msg{margin-top:10px;padding:9px 11px;border-radius:8px;background:#1a3626;color:#9cf0be;font-size:13px}\n      .sp-pwa-guide{margin-top:10px;padding:11px;border-radius:9px;background:#1f2836;border:1px solid #354154;font-size:13px;line-height:1.5;color:#dbe2ec}\n      .sp-holiday-sticker{position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:9500;width:190px;max-width:34vw;background:transparent!important;pointer-events:none;user-select:none;-webkit-user-select:none;transition:opacity .35s ease,transform .35s ease,bottom .25s ease}\n      .sp-holiday-sticker.sp-holiday-lifted{bottom:calc(86px + env(safe-area-inset-bottom,0px))}\n      .sp-holiday-sticker.sp-holiday-closing{opacity:0;transform:scale(.82) translateY(14px)}\n      .sp-holiday-inner{position:relative;width:100%;background:transparent;animation:spHolidayFloat 3.6s ease-in-out infinite}\n      .sp-holiday-img{display:block;width:100%;height:auto;background:transparent;filter:drop-shadow(0 6px 14px rgba(0,0,0,.45)) drop-shadow(0 0 10px rgba(240,197,46,.28));animation:spHolidayGlow 2.8s ease-in-out infinite alternate}\n      .sp-holiday-close{position:absolute;top:-6px;right:-4px;width:24px;height:24px;min-height:24px!important;min-width:24px!important;padding:0!important;margin:0;border-radius:999px;border:1px solid rgba(255,255,255,.35);background:rgba(15,20,29,.84);color:#fff;font-size:13px;font-weight:800;line-height:1;display:flex;align-items:center;justify-content:center;cursor:pointer;pointer-events:auto;box-shadow:0 3px 10px rgba(0,0,0,.45);transition:background .18s ease,transform .18s ease;z-index:2;touch-action:manipulation}\n      .sp-holiday-close:hover,.sp-holiday-close:focus-visible{background:#c62828;transform:scale(1.08);outline:none}\n      .sp-holiday-spark{position:absolute;font-size:13px;line-height:1;pointer-events:none;text-shadow:0 0 8px rgba(255,220,90,.9);animation:spHolidayTwinkle 2.2s ease-in-out infinite}\n      .sp-holiday-spark.s1{top:-6px;left:10%;color:#ffe066;animation-delay:0s}\n      .sp-holiday-spark.s2{top:18%;right:4%;color:#fff;font-size:11px;animation-delay:.75s}\n      .sp-holiday-spark.s3{bottom:10%;left:2%;color:#ffd43b;font-size:12px;animation-delay:1.4s}\n      @keyframes spHolidayFloat{0%,100%{transform:translateY(0) rotate(-1deg)}50%{transform:translateY(-7px) rotate(1.2deg)}}\n      @keyframes spHolidayGlow{0%{filter:drop-shadow(0 6px 14px rgba(0,0,0,.45)) drop-shadow(0 0 8px rgba(240,197,46,.22))}100%{filter:drop-shadow(0 8px 16px rgba(0,0,0,.5)) drop-shadow(0 0 15px rgba(255,215,70,.48))}}\n      @keyframes spHolidayTwinkle{0%,100%{opacity:.25;transform:scale(.75) rotate(0deg)}50%{opacity:1;transform:scale(1.2) rotate(18deg)}}\n      @media (max-width:900px){.sp-holiday-sticker{width:152px;right:10px;bottom:calc(12px + env(safe-area-inset-bottom,0px))}}\n      @media (max-width:560px){.sp-holiday-sticker{width:118px;max-width:32vw;right:8px;bottom:calc(10px + env(safe-area-inset-bottom,0px))}.sp-holiday-close{width:22px;height:22px;min-height:22px!important;min-width:22px!important;font-size:12px}.sp-holiday-spark{font-size:10px}}\n      @media (prefers-reduced-motion:reduce){.sp-holiday-inner,.sp-holiday-img,.sp-holiday-spark{animation:none!important}}\n      @media print{.pwa-actions-wrap,.sp-pwa-backdrop,.sp-holiday-sticker{display:none!important}}\n    ";
    document.head.appendChild(style);
  }
  function getAppUrl() {
    const h = (window.location.hostname || "").toLowerCase();
    if (h === "systeme-experts.com" || h === "www.systeme-experts.com" || h.endsWith(".vercel.app")) {
      return "https://www.systeme-experts.com/";
    }
    try {
      return new URL("./", window.location.href).href;
    } catch (_) {
      return "https://www.systeme-experts.com/";
    }
  }
  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  }
  function ensureModal() {
    let modal = document.getElementById("spPwaModal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "spPwaModal";
    modal.className = "sp-pwa-backdrop hidden";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.innerHTML = '\n      <div class="sp-pwa-dialog">\n        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">\n          <div style="display:flex;align-items:center;gap:10px">\n            <img src="./icons/logo.png" alt="SYSTEM PRO" style="width:34px;height:34px;border-radius:8px;background:#fff;padding:2px;object-fit:contain">\n            <div>\n              <strong id="spPwaTitle" style="color:#f0c52e;font-size:16px">SYSTEM PRO V40</strong>\n              <div id="spPwaSubtitle" style="font-size:12px;color:#b8bec9">Application & Partage</div>\n            </div>\n          </div>\n          <button type="button" class="sp-pwa-btn sec" id="spPwaCloseBtn" style="min-height:36px;padding:6px 11px">Fermer</button>\n        </div>\n\n        <div id="spPwaInstallSection" class="sp-pwa-guide hidden"></div>\n\n        <div id="spPwaThanksSection" class="sp-pwa-guide hidden" style="margin-top:12px">\n          <div style="font-size:15px;font-weight:800;color:#f0c52e;margin-bottom:6px">🙏 Merci d’avoir accepté et choisi SYSTEM PRO !</div>\n          <p style="margin:0 0 8px">Nous vous remercions chaleureusement pour votre confiance et vous promettons une <b>excellente expérience</b> au quotidien pour piloter votre activité avec rapidité, clarté et simplicité.</p>\n          <p style="margin:0 0 8px"><b>🔒 Fiabilité garantie de la PWA :</b> cette application est conçue avec une architecture moderne ultra-fiable qui fonctionne <b>en ligne comme hors ligne (sans internet)</b>. Vos ventes, produits et fiches sont protégés localement et synchronisés sur votre compte multi-appareils sans aucune perte.</p>\n          <div style="margin-top:10px;padding:10px 12px;border-radius:9px;background:#141b26;border:1px solid #4d3f18">\n            <div style="color:#f0c52e;font-weight:800;font-size:13.5px">👨‍💻 Créateur du système : Alazy Roblichington</div>\n            <p style="margin:5px 0 10px;font-size:12.5px;color:#dbe2ec">N’hésitez pas à le contacter au <b>+50936882966</b> en cas d’<b>offre de travail</b>, de développement d’applications web/mobiles, de systèmes sur mesure ou de partenariat technologique.</p>\n            <div style="display:flex;gap:8px;flex-wrap:wrap">\n              <a class="sp-pwa-btn wa" href="https://wa.me/50936882966?text=Bonjour%20Alazy%20Roblichington%2C%20je%20vous%20contacte%20depuis%20SYSTEM%20PRO%20pour%20une%20opportunit%C3%A9%20de%20travail%20%2F%20projet." target="_blank" rel="noopener noreferrer" style="min-height:38px;padding:7px 11px;font-size:12.5px">💬 WhatsApp +50936882966</a>\n              <a class="sp-pwa-btn sec" href="tel:+50936882966" style="min-height:38px;padding:7px 11px;font-size:12.5px">📞 Appeler +50936882966</a>\n            </div>\n          </div>\n        </div>\n\n        <div id="spPwaShareSection" style="margin-top:12px">\n          <div style="font-size:13px;color:#b8bec9">Lien officiel de l\'application (à ouvrir sur téléphone, tablette, PC ou borlette) :</div>\n          <div class="sp-pwa-row">\n            <input id="spPwaLinkInput" type="text" readonly aria-label="Lien SYSTEM PRO">\n            <button type="button" class="sp-pwa-btn" id="spPwaCopyBtn">Copier</button>\n          </div>\n          <div id="spPwaFeedback" class="sp-pwa-msg hidden"></div>\n          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">\n            <a id="spPwaWaLink" class="sp-pwa-btn wa" target="_blank" rel="noopener noreferrer">Envoyer sur WhatsApp</a>\n            <button type="button" class="sp-pwa-btn sec hidden" id="spPwaNativeShareBtn">Partager via…</button>\n          </div>\n        </div>\n      </div>\n    ';
    document.body.appendChild(modal);
    const close = () => modal.classList.add("hidden");
    modal.addEventListener("click", (e) => {
      if (e.target === modal) close();
    });
    modal.querySelector("#spPwaCloseBtn").addEventListener("click", close);
    modal.querySelector("#spPwaCopyBtn").addEventListener("click", async () => {
      const inp = modal.querySelector("#spPwaLinkInput");
      try {
        await copyText(inp.value);
        const fb = modal.querySelector("#spPwaFeedback");
        fb.textContent = "Lien copié dans le presse-papiers !";
        fb.classList.remove("hidden");
      } catch (_) {
      }
    });
    modal.querySelector("#spPwaNativeShareBtn").addEventListener("click", async () => {
      const url = modal.querySelector("#spPwaLinkInput").value;
      if (navigator.share) {
        try {
          await navigator.share({
            title: "SYSTEM PRO V40",
            text: "Accédez et installez SYSTEM PRO V40 (gestion commerciale en ligne et hors ligne) :",
            url
          });
        } catch (_) {
        }
      }
    });
    return modal;
  }
  function openShareModal(mode) {
    const modal = ensureModal();
    const appUrl = getAppUrl();
    const linkInp = modal.querySelector("#spPwaLinkInput");
    const waLink = modal.querySelector("#spPwaWaLink");
    const nativeBtn = modal.querySelector("#spPwaNativeShareBtn");
    const installBox = modal.querySelector("#spPwaInstallSection");
    const thanksBox = modal.querySelector("#spPwaThanksSection");
    const shareBox = modal.querySelector("#spPwaShareSection");
    const fb = modal.querySelector("#spPwaFeedback");
    fb.classList.add("hidden");
    linkInp.value = appUrl;
    const shareText = "SYSTEM PRO V40 — Ouvrez et installez l'application : ".concat(appUrl);
    waLink.href = "https://wa.me/?text=".concat(encodeURIComponent(shareText));
    nativeBtn.classList.toggle("hidden", typeof navigator.share !== "function");
    if (mode === "thanks") {
      modal.querySelector("#spPwaTitle").textContent = "Remerciements & Créateur";
      modal.querySelector("#spPwaSubtitle").textContent = "SYSTEM PRO • Fiabilité & Excellence";
      installBox.classList.add("hidden");
      if (thanksBox) thanksBox.classList.remove("hidden");
      if (shareBox) shareBox.classList.add("hidden");
    } else if (mode === "install") {
      modal.querySelector("#spPwaTitle").textContent = "Télécharger / Installer SYSTEM PRO";
      modal.querySelector("#spPwaSubtitle").textContent = "Installation PWA multi-appareils";
      installBox.classList.remove("hidden");
      if (thanksBox) thanksBox.classList.add("hidden");
      if (shareBox) shareBox.classList.remove("hidden");
      if (isStandalone()) {
        installBox.innerHTML = "<strong>Application déjà installée ✓</strong><br>SYSTEM PRO s’exécute déjà en mode application installée sur cet appareil.";
      } else if (isIos()) {
        installBox.innerHTML = "<strong>Sur iPhone / iPad (Safari) :</strong><br>1. Touchez le bouton <b>Partager</b> (carré avec flèche en bas).<br>2. Choisissez <b>« Sur l’écran d’accueil »</b> puis <b>Ajouter</b>.";
      } else {
        installBox.innerHTML = "<strong>Sur Android / Chrome / Edge / Borlette :</strong><br>Ouvrez le menu du navigateur (<b>⋮</b> ou <b>⋯</b>) puis sélectionnez <b>« Installer l’application »</b> ou <b>« Ajouter à l’écran d’accueil »</b>.";
      }
    } else {
      modal.querySelector("#spPwaTitle").textContent = "Partager le lien SYSTEM PRO";
      modal.querySelector("#spPwaSubtitle").textContent = "Copier ou envoyer l’accès à l’application";
      installBox.classList.add("hidden");
      if (thanksBox) thanksBox.classList.add("hidden");
      if (shareBox) shareBox.classList.remove("hidden");
    }
    modal.classList.remove("hidden");
  }
  function refreshInstallButtons() {
    const standalone = isStandalone();
    document.querySelectorAll("#pwaInstallBtn, [data-pwa-install]").forEach((btn) => {
      if (standalone) {
        btn.textContent = "✓ App installée";
        btn.classList.add("installed");
      } else {
        btn.textContent = "⬇ Télécharger l’app";
        btn.classList.remove("installed");
      }
    });
  }
  async function handleInstallClick() {
    if (isStandalone()) {
      openShareModal("install");
      return;
    }
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        deferredPrompt = null;
        if (choice && choice.outcome === "accepted") {
          refreshInstallButtons();
          openShareModal("thanks");
          return;
        }
      } catch (_) {
      }
    }
    openShareModal("install");
  }
  async function handleShareClick() {
    openShareModal("share");
  }
  function handleThanksClick() {
    openShareModal("thanks");
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    refreshInstallButtons();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    refreshInstallButtons();
    openShareModal("thanks");
  });
  const HOLIDAY_DISMISS_KEY = "sp_holiday_2027_closed";
  const HOLIDAY_EXPIRES_AT = new Date(2027, 0, 1, 0, 0, 0, 0).getTime();
  function mountHolidaySticker() {
    if (Date.now() >= HOLIDAY_EXPIRES_AT) return;
    try {
      if (window.sessionStorage && sessionStorage.getItem(HOLIDAY_DISMISS_KEY) === "1") return;
    } catch (_) {
    }
    if (document.getElementById("spHolidaySticker") || !document.body) return;
    const wrap = document.createElement("div");
    wrap.id = "spHolidaySticker";
    wrap.className = "sp-holiday-sticker";
    wrap.setAttribute("role", "complementary");
    wrap.setAttribute("aria-label", "Joyeux Noël et Bonne Année 2027 - SYSTEM PRO");
    wrap.innerHTML = '<div class="sp-holiday-inner"><button type="button" class="sp-holiday-close" id="spHolidayCloseBtn" title="Fermer" aria-label="Fermer le sticker de Noël">✕</button><span class="sp-holiday-spark s1" aria-hidden="true">✦</span><span class="sp-holiday-spark s2" aria-hidden="true">❄</span><span class="sp-holiday-spark s3" aria-hidden="true">✨</span><img class="sp-holiday-img" src="./icons/noel-2027-sticker.png" alt="Joyeux Noël et Bonne Année 2027 - SYSTEM PRO" decoding="async" draggable="false"></div>';
    document.body.appendChild(wrap);
    let expiryTimer = null;
    let expiryInterval = null;
    let liftObserver = null;
    function syncLiftForFloatingBar() {
      const cartBar2 = document.getElementById("floatingCartBar");
      const lifted = Boolean(cartBar2 && !cartBar2.classList.contains("hidden"));
      wrap.classList.toggle("sp-holiday-lifted", lifted);
    }
    function removeSticker(rememberDismiss) {
      if (expiryTimer) {
        clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      if (expiryInterval) {
        clearInterval(expiryInterval);
        expiryInterval = null;
      }
      if (liftObserver) {
        try {
          liftObserver.disconnect();
        } catch (_) {
        }
        liftObserver = null;
      }
      if (rememberDismiss) {
        try {
          if (window.sessionStorage) sessionStorage.setItem(HOLIDAY_DISMISS_KEY, "1");
        } catch (_) {
        }
      }
      wrap.classList.add("sp-holiday-closing");
      setTimeout(() => {
        if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      }, 360);
    }
    const closeBtn = wrap.querySelector("#spHolidayCloseBtn");
    if (closeBtn) {
      closeBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        removeSticker(true);
      });
    }
    syncLiftForFloatingBar();
    const cartBar = document.getElementById("floatingCartBar");
    if (cartBar && typeof MutationObserver !== "undefined") {
      liftObserver = new MutationObserver(syncLiftForFloatingBar);
      liftObserver.observe(cartBar, { attributes: true, attributeFilter: ["class"] });
    }
    function checkHolidayExpiry() {
      if (Date.now() >= HOLIDAY_EXPIRES_AT) {
        removeSticker(false);
      }
    }
    const remainingMs = HOLIDAY_EXPIRES_AT - Date.now();
    if (remainingMs > 0 && remainingMs <= 2147483647) {
      expiryTimer = setTimeout(checkHolidayExpiry, remainingMs + 50);
    }
    expiryInterval = setInterval(checkHolidayExpiry, 6e4);
  }
  function bindButtons() {
    injectStyles();
    refreshInstallButtons();
    mountHolidaySticker();
    document.querySelectorAll("#pwaInstallBtn, [data-pwa-install]").forEach((btn) => {
      if (btn.dataset.pwaBound) return;
      btn.dataset.pwaBound = "1";
      btn.addEventListener("click", handleInstallClick);
    });
    document.querySelectorAll("#pwaShareBtn, [data-pwa-share]").forEach((btn) => {
      if (btn.dataset.pwaBound) return;
      btn.dataset.pwaBound = "1";
      btn.addEventListener("click", handleShareClick);
    });
    document.querySelectorAll("#pwaThanksBtn, [data-pwa-thanks]").forEach((btn) => {
      if (btn.dataset.pwaBound) return;
      btn.dataset.pwaBound = "1";
      btn.addEventListener("click", handleThanksClick);
    });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindButtons);
  } else {
    bindButtons();
  }
  window.SystemProPWA = {
    openInstall: handleInstallClick,
    openShare: handleShareClick,
    openThanks: handleThanksClick,
    getAppUrl
  };
})();
