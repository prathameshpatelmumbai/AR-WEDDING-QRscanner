import QRCode from 'qrcode';

/**
 * Detect whether the current viewport/device is a mobile phone or tablet.
 * Allows ?preview=mobile or ?demo=1 only when explicitly requested for verification.
 */
export function isMobileDevice() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('preview') === 'mobile' || params.get('demo') === '1') {
    return true;
  }

  const ua = navigator.userAgent || '';
  const mobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|CriOS|FxiOS/i.test(ua);
  const coarsePointer = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const anyCoarse = window.matchMedia?.('(any-pointer: coarse)')?.matches ?? false;
  const smallScreenTouch = (navigator.maxTouchPoints || 0) > 1 && Math.min(screen.width || 9999, screen.height || 9999) <= 1024;

  return mobileUA || coarsePointer || (anyCoarse && smallScreenTouch) || smallScreenTouch;
}

/**
 * Render the desktop/laptop fallback screen ("Please open this on your phone")
 * with a crisp scannable QR code pointing to this exact deployment URL.
 */
export async function initDesktopFallback(config) {
  const container = document.getElementById('desktop-fallback');
  const canvas = document.getElementById('desktop-qr-canvas');
  const urlLabel = document.getElementById('desktop-url-label');
  const copyBtn = document.getElementById('btn-copy-url');
  const dlLink = document.getElementById('btn-download-qr');
  const coupleSub = document.getElementById('desktop-couple-sub');
  const blessing = document.getElementById('desktop-blessing');

  container.classList.remove('hidden');

  if (blessing && config.couple?.blessing) {
    blessing.textContent = config.couple.blessing;
  }
  if (coupleSub && config.couple) {
    coupleSub.textContent = `Scan with your phone camera to experience ${config.couple.groomName} & ${config.couple.brideName}'s 3D AR Wedding Invitation.`;
  }

  const targetUrl = `${window.location.origin}${window.location.pathname}`;
  urlLabel.textContent = targetUrl;

  await QRCode.toCanvas(canvas, targetUrl, {
    width: 220,
    margin: 3, // quiet zone
    errorCorrectionLevel: 'H',
    color: {
      dark: '#2D040E',
      light: '#FFFFFF',
    },
  });

  if (dlLink) {
    dlLink.href = canvas.toDataURL('image/png');
  }

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(targetUrl);
        copyBtn.textContent = 'Link Copied!';
        setTimeout(() => {
          copyBtn.textContent = 'Copy Invitation Link';
        }, 2000);
      } catch {
        copyBtn.textContent = targetUrl;
      }
    });
  }
}
