package net.orvya.odsign.pades;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Cache LRU curto para idempotência por requestId (§13.9). Limitado por número de entradas, bytes totais e TTL,
 * para não estourar a heap (o resultado pode conter PDFs de até 50 MB).
 */
public final class IdempotencyCache {
  public record Entry(String inputHash, byte[] body, long at) {}

  private final int maxEntries;
  private final long maxBytes;
  private final long ttlMs;
  private final LinkedHashMap<String, Entry> map = new LinkedHashMap<>(16, 0.75f, true);
  private long bytes = 0;

  public IdempotencyCache(int maxEntries, long maxBytes, long ttlMs) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.ttlMs = ttlMs;
  }

  public synchronized Entry get(String key) {
    Entry e = map.get(key);
    if (e == null) return null;
    if (System.currentTimeMillis() - e.at() > ttlMs) { remove(key); return null; }
    return e;
  }

  public synchronized void put(String key, String inputHash, byte[] body) {
    if (body.length > maxBytes) return;
    remove(key);
    map.put(key, new Entry(inputHash, body, System.currentTimeMillis()));
    bytes += body.length;
    Iterator<Map.Entry<String, Entry>> it = map.entrySet().iterator();
    while (it.hasNext() && (map.size() > maxEntries || bytes > maxBytes)) {
      Map.Entry<String, Entry> eldest = it.next();
      bytes -= eldest.getValue().body().length;
      it.remove();
    }
  }

  private void remove(String key) {
    Entry old = map.remove(key);
    if (old != null) bytes -= old.body().length;
  }

  public synchronized int size() { return map.size(); }
}
