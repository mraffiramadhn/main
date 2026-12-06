(() => {
  const SITE_KEY = '0x4AAAAAAGi07q70VpvkcDTf';
  let widgetId = null, token = '', loading = null, loadError = null, waiters = [];
  const settle = (error, value) => waiters.splice(0).forEach(({resolve,reject}) => error ? reject(error) : resolve(value));
  const load = () => {
    if (window.turnstile) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      let script = document.querySelector('script[data-rama-turnstile]');
      if (!script) {
        script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true; script.defer = true; script.dataset.ramaTurnstile = '1';
        document.head.appendChild(script);
      }
      script.addEventListener('load', resolve, { once: true });
      script.addEventListener('error', () => reject(new Error('Cloudflare Turnstile gagal dimuat. Periksa koneksi lalu muat ulang.')), { once: true });
    });
    return loading;
  };
  async function init() {
    const host = document.getElementById('turnstile-widget');
    if (!host || widgetId !== null) return;
    try {
      await load();
      if (widgetId !== null || !host.isConnected) return;
      widgetId = window.turnstile.render(host, {
        sitekey: SITE_KEY,
        theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
        callback: value => { token = value; settle(null, value); },
        'expired-callback': () => { token = ''; settle(new Error('Verifikasi kedaluwarsa. Silakan verifikasi ulang.')); },
        'error-callback': () => { token = ''; settle(new Error('Verifikasi gagal. Silakan coba lagi.')); }
      });
    } catch (error) {
      const note = document.getElementById('turnstile-status');
      loadError = error;
      if (note) note.textContent = error.message;
    }
  }
  window.ramaTurnstile = {
    init,
    async getToken() {
      await init();
      if (!window.turnstile) throw loadError || new Error('Cloudflare Turnstile belum siap. Muat ulang halaman.');
      if (token) return token;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters = waiters.filter(item => item.resolve !== wrappedResolve);
          reject(new Error('Selesaikan verifikasi Cloudflare terlebih dahulu.'));
        }, 120000);
        const wrappedResolve = value => { clearTimeout(timer); resolve(value); };
        const wrappedReject = error => { clearTimeout(timer); reject(error); };
        waiters.push({ resolve: wrappedResolve, reject: wrappedReject });
      });
    },
    reset() { token = ''; if (widgetId !== null && window.turnstile) window.turnstile.reset(widgetId); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();