(function () {
  'use strict';

  let deferredPrompt = null;

  function isStandalone() {
    return (
      (window.matchMedia && (
        window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: minimal-ui)').matches
      )) ||
      window.navigator.standalone === true
    );
  }

  function isIos() {
    const ua = navigator.userAgent || '';
    return (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) &&
      !/CriOS|FxiOS|EdgiOS/i.test(ua);
  }

  function injectStyles() {
    if (document.getElementById('sp-pwa-styles')) return;
    const style = document.createElement('style');
    style.id = 'sp-pwa-styles';
    style.textContent = `
      .pwa-actions-wrap{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .pwa-action-btn{border:1px solid #3c4a60;border-radius:999px;min-height:38px;padding:7px 12px;font-size:12.5px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;touch-action:manipulation;white-space:nowrap;width:auto!important}
      .pwa-install-btn{background:#0e67be;color:#fff;border-color:#2980d9}
      .pwa-install-btn.installed{background:#1d3b2b;color:#6ef0a6;border-color:#2d6f4b}
      .pwa-share-btn{background:#242e3d;color:#f7f7f7}
      .sp-pwa-backdrop{position:fixed;inset:0;background:rgba(6,10,16,.78);display:flex;align-items:center;justify-content:center;padding:16px;z-index:9999}
      .sp-pwa-backdrop.hidden{display:none!important}
      .sp-pwa-dialog{width:100%;max-width:440px;background:#161d28;border:1px solid #3a414d;border-radius:15px;padding:18px;color:#f7f7f7;box-shadow:0 20px 50px rgba(0,0,0,.6)}
      .sp-pwa-row{display:flex;gap:8px;align-items:center;margin-top:10px}
      .sp-pwa-row input{flex:1;min-width:0;padding:10px;border-radius:8px;border:1px solid #596170;background:#11151b;color:#fff;font:13px ui-monospace,Consolas,monospace;min-height:42px}
      .sp-pwa-btn{border:0;border-radius:9px;padding:10px 14px;min-height:42px;background:#f0c52e;color:#111;font-weight:750;font-size:13.5px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;width:auto!important}
      .sp-pwa-btn.sec{background:#323c4c;color:#fff}
      .sp-pwa-btn.wa{background:#25D366;color:#0b2413}
      .sp-pwa-msg{margin-top:10px;padding:9px 11px;border-radius:8px;background:#1a3626;color:#9cf0be;font-size:13px}
      .sp-pwa-guide{margin-top:10px;padding:11px;border-radius:9px;background:#1f2836;border:1px solid #354154;font-size:13px;line-height:1.5;color:#dbe2ec}
      @media print{.pwa-actions-wrap,.sp-pwa-backdrop{display:none!important}}
    `;
    document.head.appendChild(style);
  }

  function getAppUrl() {
    const h = (window.location.hostname || '').toLowerCase();
    if (h === 'systeme-experts.com' || h === 'www.systeme-experts.com' || h.endsWith('.vercel.app')) {
      return 'https://www.systeme-experts.com/';
    }
    try { return new URL('./', window.location.href).href; }
    catch (_) { return 'https://www.systeme-experts.com/'; }
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  }

  function ensureModal() {
    let modal = document.getElementById('spPwaModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'spPwaModal';
    modal.className = 'sp-pwa-backdrop hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = `
      <div class="sp-pwa-dialog">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <div style="display:flex;align-items:center;gap:10px">
            <img src="./icons/logo.png" alt="SYSTEM PRO" style="width:34px;height:34px;border-radius:8px;background:#fff;padding:2px;object-fit:contain">
            <div>
              <strong id="spPwaTitle" style="color:#f0c52e;font-size:16px">SYSTEM PRO V40</strong>
              <div id="spPwaSubtitle" style="font-size:12px;color:#b8bec9">Application & Partage</div>
            </div>
          </div>
          <button type="button" class="sp-pwa-btn sec" id="spPwaCloseBtn" style="min-height:36px;padding:6px 11px">Fermer</button>
        </div>

        <div id="spPwaInstallSection" class="sp-pwa-guide hidden"></div>

        <div id="spPwaShareSection" style="margin-top:12px">
          <div style="font-size:13px;color:#b8bec9">Lien officiel de l'application (à ouvrir sur téléphone, tablette, PC ou borlette) :</div>
          <div class="sp-pwa-row">
            <input id="spPwaLinkInput" type="text" readonly aria-label="Lien SYSTEM PRO">
            <button type="button" class="sp-pwa-btn" id="spPwaCopyBtn">Copier</button>
          </div>
          <div id="spPwaFeedback" class="sp-pwa-msg hidden"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
            <a id="spPwaWaLink" class="sp-pwa-btn wa" target="_blank" rel="noopener noreferrer">Envoyer sur WhatsApp</a>
            <button type="button" class="sp-pwa-btn sec hidden" id="spPwaNativeShareBtn">Partager via…</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const close = () => modal.classList.add('hidden');
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.querySelector('#spPwaCloseBtn').addEventListener('click', close);
    modal.querySelector('#spPwaCopyBtn').addEventListener('click', async () => {
      const inp = modal.querySelector('#spPwaLinkInput');
      try {
        await copyText(inp.value);
        const fb = modal.querySelector('#spPwaFeedback');
        fb.textContent = 'Lien copié dans le presse-papiers !';
        fb.classList.remove('hidden');
      } catch (_) {}
    });
    modal.querySelector('#spPwaNativeShareBtn').addEventListener('click', async () => {
      const url = modal.querySelector('#spPwaLinkInput').value;
      if (navigator.share) {
        try {
          await navigator.share({
            title: 'SYSTEM PRO V40',
            text: 'Accédez et installez SYSTEM PRO V40 (gestion commerciale en ligne et hors ligne) :',
            url
          });
        } catch (_) {}
      }
    });
    return modal;
  }

  function openShareModal(mode) {
    const modal = ensureModal();
    const appUrl = getAppUrl();
    const linkInp = modal.querySelector('#spPwaLinkInput');
    const waLink = modal.querySelector('#spPwaWaLink');
    const nativeBtn = modal.querySelector('#spPwaNativeShareBtn');
    const installBox = modal.querySelector('#spPwaInstallSection');
    const fb = modal.querySelector('#spPwaFeedback');
    fb.classList.add('hidden');

    linkInp.value = appUrl;
    const shareText = `SYSTEM PRO V40 — Ouvrez et installez l'application : ${appUrl}`;
    waLink.href = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
    nativeBtn.classList.toggle('hidden', typeof navigator.share !== 'function');

    if (mode === 'install') {
      modal.querySelector('#spPwaTitle').textContent = 'Télécharger / Installer SYSTEM PRO';
      modal.querySelector('#spPwaSubtitle').textContent = 'Installation PWA multi-appareils';
      installBox.classList.remove('hidden');
      if (isStandalone()) {
        installBox.innerHTML = '<strong>Application déjà installée ✓</strong><br>SYSTEM PRO s’exécute déjà en mode application installée sur cet appareil.';
      } else if (isIos()) {
        installBox.innerHTML = '<strong>Sur iPhone / iPad (Safari) :</strong><br>1. Touchez le bouton <b>Partager</b> (carré avec flèche en bas).<br>2. Choisissez <b>« Sur l’écran d’accueil »</b> puis <b>Ajouter</b>.';
      } else {
        installBox.innerHTML = '<strong>Sur Android / Chrome / Edge / Borlette :</strong><br>Ouvrez le menu du navigateur (<b>⋮</b> ou <b>⋯</b>) puis sélectionnez <b>« Installer l’application »</b> ou <b>« Ajouter à l’écran d’accueil »</b>.';
      }
    } else {
      modal.querySelector('#spPwaTitle').textContent = 'Partager le lien SYSTEM PRO';
      modal.querySelector('#spPwaSubtitle').textContent = 'Copier ou envoyer l’accès à l’application';
      installBox.classList.add('hidden');
    }

    modal.classList.remove('hidden');
  }

  function refreshInstallButtons() {
    const standalone = isStandalone();
    document.querySelectorAll('#pwaInstallBtn, [data-pwa-install]').forEach((btn) => {
      if (standalone) {
        btn.textContent = '✓ App installée';
        btn.classList.add('installed');
      } else {
        btn.textContent = '⬇ Télécharger l’app';
        btn.classList.remove('installed');
      }
    });
  }

  async function handleInstallClick() {
    if (isStandalone()) {
      openShareModal('install');
      return;
    }
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        deferredPrompt = null;
        if (choice && choice.outcome === 'accepted') {
          refreshInstallButtons();
          return;
        }
      } catch (_) {}
    }
    openShareModal('install');
  }

  async function handleShareClick() {
    openShareModal('share');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    refreshInstallButtons();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    refreshInstallButtons();
  });

  function bindButtons() {
    injectStyles();
    refreshInstallButtons();
    document.querySelectorAll('#pwaInstallBtn, [data-pwa-install]').forEach((btn) => {
      if (btn.dataset.pwaBound) return;
      btn.dataset.pwaBound = '1';
      btn.addEventListener('click', handleInstallClick);
    });
    document.querySelectorAll('#pwaShareBtn, [data-pwa-share]').forEach((btn) => {
      if (btn.dataset.pwaBound) return;
      btn.dataset.pwaBound = '1';
      btn.addEventListener('click', handleShareClick);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindButtons);
  } else {
    bindButtons();
  }

  window.SystemProPWA = {
    openInstall: handleInstallClick,
    openShare: handleShareClick,
    getAppUrl: getAppUrl
  };
})();
