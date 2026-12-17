// Storage wrapper. Production uses Netlify Blobs (private: only server code
// with the site's credentials can read it). Tests swap in an in-memory store.

let override = null;

export function useMemoryStore() {
  const data = new Map();
  override = {
    async getJSON(key) {
      return data.has(key) ? JSON.parse(data.get(key).value) : null;
    },
    async setJSON(key, value) {
      data.set(key, { value: JSON.stringify(value) });
    },
    async getBytes(key) {
      const e = data.get(key);
      return e ? { bytes: e.bytes, metadata: e.metadata || {} } : null;
    },
    async setBytes(key, bytes, metadata = {}) {
      data.set(key, { bytes: new Uint8Array(bytes), metadata });
    },
    async del(key) {
      data.delete(key);
    },
    async list(prefix) {
      return [...data.keys()].filter((k) => k.startsWith(prefix)).sort();
    },
    _data: data,
  };
  return override;
}

let blobStore = null;
async function blobs() {
  if (!blobStore) {
    const { getStore } = await import("@netlify/blobs");
    blobStore = getStore({ name: "lynx-redesign", consistency: "strong" });
  }
  return blobStore;
}

export function store() {
  if (override) return override;
  return {
    async getJSON(key) {
      return (await blobs()).get(key, { type: "json" });
    },
    async setJSON(key, value) {
      await (await blobs()).setJSON(key, value);
    },
    async getBytes(key) {
      const r = await (await blobs()).getWithMetadata(key, { type: "arrayBuffer" });
      return r ? { bytes: new Uint8Array(r.data), metadata: r.metadata || {} } : null;
    },
    async setBytes(key, bytes, metadata = {}) {
      await (await blobs()).set(key, bytes, { metadata });
    },
    async del(key) {
      await (await blobs()).delete(key);
    },
    async list(prefix) {
      const { blobs: items } = await (await blobs()).list({ prefix });
      return items.map((b) => b.key).sort();
    },
  };
}

// Keys must never be built from raw user input without this check.
export function safeId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(id);
}
