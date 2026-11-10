/** Executado no Chromium. Limita o corpo antes do base64 e cancela rede/leitor no prazo. */
export const PAGE_FETCH = `(async (req) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  let reader;
  try {
    const init = { method: req.method, headers: req.headers, credentials: "include", redirect: "follow", signal: controller.signal };
    if (req.body !== null) init.body = req.body;
    if (req.referer) init.referrer = req.referer;
    const response = await fetch(req.url, init);
    if (Number(response.headers.get("content-length")) > req.maxBytes) {
      await response.body?.cancel();
      throw new Error("A resposta do tribunal é grande demais.");
    }
    reader = response.body?.getReader();
    const chunks = [];
    let size = 0;
    if (reader) for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > req.maxBytes) throw new Error("A resposta do tribunal é grande demais.");
      chunks.push(value);
    }
    let binary = "";
    for (const bytes of chunks)
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { status: response.status, url: response.url, redirected: response.redirected, headers: [...response.headers.entries()], body: btoa(binary) };
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (reader) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
})`;
