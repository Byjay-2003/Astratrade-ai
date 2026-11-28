import { translations } from "./i18n.js";

let deferredInstallPrompt = null;

function isStandaloneMode() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: minimal-ui)").matches ||
    window.navigator.standalone === true
  );
}

function isIosSafari() {
  const ua = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isWebkit = /WebKit/i.test(ua);
  const isCriOS = /CriOS|FxiOS|EdgiOS/i.test(ua);
  return isIos && isWebkit && !isCriOS;
}

function getLang() {
  const select = document.getElementById("language");
  return (select && select.value) || document.documentElement.lang || "fr";
}

/**
 * Update the online/offline indicator badge in the topbar.
 */
export function updateNetworkStatus() {
  const badge = document.getElementById("netStatus");
  if (!badge) return;

  const lang = getLang();
  const dict = translations[lang] || translations.fr;
  const online = navigator.onLine;

  badge.textContent = online ? dict.netOnline : dict.netOffline;
  badge.classList.toggle("offline", !online);
  badge.setAttribute("aria-label", online ? "Online" : "Offline");
}

function updateInstallVisibility() {
  const installBtn = document.getElementById("installBtn");
  if (!installBtn) return;

  if (isStandaloneMode()) {
    installBtn.classList.add("hidden");
    return;
  }

  if (deferredInstallPrompt || isIosSafari()) {
    installBtn.classList.remove("hidden");
  } else {
    installBtn.classList.add("hidden");
  }
}

let shareResetTimer = null;

function getPwaShareUrl() {
  return new URL("./", window.location.href).href;
}

async function copyTextFallback(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  return ok;
}

function ensureShareModal() {
  let modal = document.getElementById("pwaShareModal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "pwaShareModal";
  modal.className = "pwa-share-backdrop hidden";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "pwaShareModalTitle");

  modal.innerHTML = `
    <div class="card pwa-share-dialog">
      <div class="pwa-share-head">
        <div>
          <div class="eyebrow">ASTRATRADE AI · PWA</div>
          <h3 class="section-title" id="pwaShareModalTitle" data-i18n="shareModalTitle" style="margin:4px 0 0">Partager le lien de la PWA</h3>
        </div>
        <button class="pill btn-sm" id="pwaShareCloseBtn" type="button" data-i18n="closeLabel">Fermer</button>
      </div>
      <p class="sub" id="pwaShareModalSub" data-i18n="shareModalSub" style="margin:10px 0 14px">Copiez ou partagez ce lien pour ouvrir et installer ASTRATRADE AI sur mobile ou ordinateur :</p>
      <div class="pwa-share-url-row">
        <input class="pwa-share-input mono" id="pwaShareUrlInput" type="text" readonly aria-label="Lien PWA">
        <button class="btn btn-sm" id="pwaCopyLinkBtn" type="button" data-i18n="copyLinkBtn">Copier le lien</button>
      </div>
      <div class="notice hidden" id="pwaShareStatus" style="margin-top:10px"></div>
      <div class="inline-actions" style="margin-top:14px">
        <a class="btn btn-whatsapp btn-sm" id="pwaWhatsappShareBtn" target="_blank" rel="noopener noreferrer" style="text-decoration:none" data-i18n="whatsappShareBtn">Envoyer sur WhatsApp</a>
        <button class="btn secondary btn-sm hidden" id="pwaNativeShareBtn" type="button" data-i18n="nativeShareBtn">Partager via...</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const closeModal = () => modal.classList.add("hidden");
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeModal();
  });
  modal.querySelector("#pwaShareCloseBtn").addEventListener("click", closeModal);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) {
      closeModal();
    }
  });

  const urlInput = modal.querySelector("#pwaShareUrlInput");
  urlInput.addEventListener("click", () => urlInput.select());

  const copyBtn = modal.querySelector("#pwaCopyLinkBtn");
  const statusEl = modal.querySelector("#pwaShareStatus");
  copyBtn.addEventListener("click", async () => {
    const shareUrl = urlInput.value;
    const dict = translations[getLang()] || translations.fr;
    try {
      await copyTextFallback(shareUrl);
      statusEl.textContent = `${dict.shareAppCopied || "✓ Lien copié"} : ${shareUrl}`;
      statusEl.classList.remove("hidden");
      showShareFeedback(document.getElementById("sharePwaBtn"));
    } catch {
      urlInput.focus();
      urlInput.select();
    }
  });

  const nativeBtn = modal.querySelector("#pwaNativeShareBtn");
  nativeBtn.addEventListener("click", async () => {
    const shareUrl = urlInput.value;
    const dict = translations[getLang()] || translations.fr;
    if (!navigator.share) return;
    try {
      await navigator.share({
        title: "ASTRATRADE AI",
        text: dict.shareAppText || "ASTRATRADE AI",
        url: shareUrl
      });
    } catch (err) {
      if (err && err.name !== "AbortError") {
        urlInput.focus();
        urlInput.select();
      }
    }
  });

  return modal;
}

function openShareModal() {
  const modal = ensureShareModal();
  const shareUrl = getPwaShareUrl();
  const dict = translations[getLang()] || translations.fr;

  modal.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (dict[key]) el.textContent = dict[key];
  });

  const urlInput = modal.querySelector("#pwaShareUrlInput");
  urlInput.value = shareUrl;

  const statusEl = modal.querySelector("#pwaShareStatus");
  statusEl.classList.add("hidden");
  statusEl.textContent = "";

  const waBtn = modal.querySelector("#pwaWhatsappShareBtn");
  const waMessage = `${dict.shareAppText || "ASTRATRADE AI"} ${shareUrl}`;
  waBtn.href = `https://wa.me/?text=${encodeURIComponent(waMessage)}`;

  const nativeBtn = modal.querySelector("#pwaNativeShareBtn");
  nativeBtn.classList.toggle("hidden", typeof navigator.share !== "function");

  modal.classList.remove("hidden");
  urlInput.focus();
  urlInput.select();
}

function showShareFeedback(shareBtn) {
  if (!shareBtn) return;
  const label = shareBtn.querySelector("[data-i18n='shareApp']") || shareBtn;
  const dict = translations[getLang()] || translations.fr;
  label.textContent = dict.shareAppCopied || "✓ Lien copié";
  shareBtn.classList.add("copied");
  clearTimeout(shareResetTimer);
  shareResetTimer = setTimeout(() => {
    const currentDict = translations[getLang()] || translations.fr;
    label.textContent = currentDict.shareApp || "Partager";
    shareBtn.classList.remove("copied");
  }, 2500);
}

/**
 * Register the service worker and bind install/share/network listeners.
 */
export function initPWA() {
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch((err) => {
        console.warn("Service Worker registration failed:", err);
      });
    });
  }

  const installBtn = document.getElementById("installBtn");
  const shareBtn = document.getElementById("sharePwaBtn");
  const iosBanner = document.getElementById("iosInstallBanner");
  const iosCloseBtn = document.getElementById("iosInstallClose");

  if (shareBtn) {
    shareBtn.addEventListener("click", () => {
      openShareModal();
    });
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    updateInstallVisibility();
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    if (iosBanner) iosBanner.classList.add("hidden");
    updateInstallVisibility();
  });

  if (installBtn) {
    installBtn.addEventListener("click", async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        updateInstallVisibility();
        return;
      }
      if (isIosSafari() && iosBanner) {
        iosBanner.classList.toggle("hidden");
      }
    });
  }

  if (iosCloseBtn && iosBanner) {
    iosCloseBtn.addEventListener("click", () => {
      iosBanner.classList.add("hidden");
    });
  }

  window.addEventListener("online", updateNetworkStatus);
  window.addEventListener("offline", updateNetworkStatus);

  // iOS standalone WebKit safeguard: keep editable fields responsive inside direct taps
  if (isStandaloneMode()) {
    document.addEventListener(
      "touchend",
      (event) => {
        const el = event.target && event.target.closest("input, textarea");
        if (!el || el.readOnly || el.disabled) return;
        if (document.activeElement !== el) {
          el.focus();
        }
      },
      { passive: true }
    );

    document.addEventListener(
      "blur",
      (event) => {
        const tag = event.target && event.target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
          window.scrollTo(window.scrollX, window.scrollY);
        }
      },
      true
    );
  }

  updateNetworkStatus();
  updateInstallVisibility();
}
