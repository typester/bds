// Reads public tables of the game through the community relays, which speak SpacetimeDB's JSON protocol and accept
// any origin. bitcraftsync sends an initial row as an object by column name; bitjita sends it as an array, so its
// columns come from bitjita's schema endpoint.

export type Row = Record<string, unknown>;

interface Relay {
  name: string;
  url: (module: string) => string;
}

const RELAYS: Relay[] = [
  {
    name: "relay.bitcraftsync.app",
    url: (m) => `wss://relay.bitcraftsync.app:${3000 + regionNumber(m)}/v1/database/${m}/subscribe?compression=None`,
  },
  { name: "relay.bitjita.com", url: (m) => `wss://relay.bitjita.com/v1/database/${m}/subscribe?compression=None` },
];

function regionNumber(module: string): number {
  const m = /^idc-(\d+)$/.exec(module);
  return m ? Number(m[1]) : 0;
}

// Entity ids pass 2^53; quote every long integer before JSON.parse so none loses precision.
export function parseLossless(text: string): unknown {
  return JSON.parse(text.replace(/([[:,]\s*)(-?\d{16,})(?=\s*[,\]}])/g, '$1"$2"'));
}

const schemas = new Map<string, Promise<Record<string, string[]>>>();

function bitjitaColumns(module: string): Promise<Record<string, string[]>> {
  let p = schemas.get(module);
  if (!p) {
    p = fetch(`https://relay.bitjita.com/v1/database/${module}/schema?version=9`)
      .then((r) => r.json())
      .then((schema) => {
        const types = schema.typespace.types;
        const out: Record<string, string[]> = {};
        for (const t of schema.tables) {
          const elements = types[t.product_type_ref].Product.elements;
          out[t.name] = elements.map((e: { name: { some?: string } }) => e.name.some ?? "");
        }
        return out;
      });
    p.catch(() => schemas.delete(module));
    schemas.set(module, p);
  }
  return p;
}

function subscribeOnce(relay: Relay, module: string, queries: string[], timeoutMs: number): Promise<Record<string, unknown[]>> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(relay.url(module), "v1.json.spacetimedb");
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`${relay.name}: no answer in ${timeoutMs / 1000} s`));
    }, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify({ Subscribe: { query_strings: queries, request_id: 1 } }));
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`${relay.name}: connection failed`));
    };
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.SubscriptionError) {
        clearTimeout(timer);
        ws.close();
        reject(new Error(`${relay.name}: ${msg.SubscriptionError.error}`));
        return;
      }
      const initial = msg.InitialSubscription;
      if (!initial) return;
      clearTimeout(timer);
      ws.close();
      const tables: Record<string, unknown[]> = {};
      for (const table of initial.database_update.tables) {
        const rows = (tables[table.table_name] ??= []);
        for (const update of table.updates) {
          for (const insert of update.inserts) rows.push(typeof insert === "string" ? parseLossless(insert) : insert);
        }
      }
      resolve(tables);
    };
  });
}

/** Rows of every table the queries touch, as objects by column name. A table no row matched is absent. */
export async function query(module: string, queries: string[], timeoutMs = 60_000): Promise<Record<string, Row[]>> {
  const errors: string[] = [];
  for (const relay of RELAYS) {
    try {
      const tables = await subscribeOnce(relay, module, queries, timeoutMs);
      const out: Record<string, Row[]> = {};
      let columns: Record<string, string[]> | null = null;
      for (const [name, rows] of Object.entries(tables)) {
        if (rows.length && Array.isArray(rows[0])) columns ??= await bitjitaColumns(module);
        out[name] = rows.map((r) =>
          Array.isArray(r) ? Object.fromEntries((columns?.[name] ?? []).map((c, i) => [c, r[i]])) : (r as Row),
        );
      }
      return out;
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e));
    }
  }
  throw new Error(errors.join("; "));
}

/** The tag of a sum-type column, which both relays send as [tag, payload]. */
export function tagOf(value: unknown): number {
  return Array.isArray(value) ? Number(value[0]) : Number(value);
}
