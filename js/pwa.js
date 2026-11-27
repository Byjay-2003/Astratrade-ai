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

/**
 * Register the service worker and bind install/network listeners.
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
  const iosBanner = document.getElementById("iosInstallBanner");
  const iosCloseBtn = document.getElementById("iosInstallClose");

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
