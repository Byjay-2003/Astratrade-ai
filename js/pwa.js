import { translations } from "./i18n.js";

let deferredInstallPrompt = null;

function isStandaloneMode() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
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

function showShareFeedback(shareBtn) {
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
    shareBtn.addEventListener("click", async () => {
      const shareUrl = getPwaShareUrl();
      const dict = translations[getLang()] || translations.fr;
      if (navigator.share) {
        try {
          await navigator.share({
            title: "ASTRATRADE AI",
            text: dict.shareAppText || "ASTRATRADE AI",
            url: shareUrl
          });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return;
        }
      }
      try {
        await copyTextFallback(shareUrl);
        showShareFeedback(shareBtn);
      } catch {
        window.prompt("Lien de la PWA :", shareUrl);
      }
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

  updateNetworkStatus();
  updateInstallVisibility();
}
