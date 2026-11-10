// Opaque sandbox: no parent DOM, credentials, legal URLs or form values.
let initialized = false;
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== 'conversion') return;
  const { pixelId, externalId, receipt } = event.data;
  if (!/^\d+$/.test(pixelId) || !['CompleteRegistration', 'StartTrial', 'Purchase'].includes(receipt?.event_name) || typeof receipt.event_id !== 'string') return;
  if (!initialized) {
    const fbq = function () { fbq.callMethod ? fbq.callMethod.apply(fbq, arguments) : fbq.queue.push(arguments); };
    fbq.queue = []; fbq.loaded = true; fbq.version = '2.0'; window.fbq = fbq; window._fbq = fbq;
    fbq('set', 'autoConfig', false, pixelId);
    fbq('consent', 'grant');
    fbq('init', pixelId, externalId ? { external_id: externalId } : {});
    const script = document.createElement('script'); script.async = true; script.src = 'https://connect.facebook.net/en_US/fbevents.js'; document.head.append(script);
    initialized = true;
  }
  window.fbq('track', receipt.event_name, receipt.event_name === 'Purchase' ? { value: receipt.value, currency: receipt.currency } : {}, { eventID: receipt.event_id });
});
parent.postMessage({ type: 'orvya-pixel-ready' }, '*');
