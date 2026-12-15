// Un DOM mínimo para correr public/admin-editor.js en las pruebas sin navegador: elementos con atributos, clases, hijos, selectores
// simples (etiqueta, [atributo], [atributo=valor], .clase, listas con coma), eventos con captura / burbuja y un reloj manual.
// Escribir con innerHTML / outerHTML / insertAdjacentHTML tira un error: el editor solo puede usar textContent y value.
import vm from 'node:vm';

type Listener = { fn: (e: FakeEvent) => void; capture: boolean };
export interface FakeEvent { type: string; target: unknown; defaultPrevented: boolean; stopped: boolean; preventDefault(): void; stopPropagation(): void; [k: string]: unknown }

const parseCompound = (s: string) => {
  const tag = /^[a-zA-Z][\w-]*/.exec(s)?.[0]?.toUpperCase() ?? '';
  const attrs = [...s.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].map((m) => [m[1]!, m[2]] as [string, string | undefined]);
  const classes = [...s.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)].map((m) => m[1]!);
  return { tag, attrs, classes };
};
// "a b" (descendiente) y "a, b" (lista); sin > ni +
const parseSel = (sel: string) => sel.split(',').map((part) => part.trim().split(/\s+/).map(parseCompound));

export class El {
  tagName: string;
  attrs = new Map<string, string>();
  children: El[] = [];
  parentNode: El | null = null;
  listeners = new Map<string, Listener[]>();
  classes = new Set<string>();
  hidden = false;
  disabled = false;
  value = '';
  id = '';
  type = '';
  rows = 0;
  _text = '';
  style: Record<string, unknown> = { setProperty: () => undefined };
  focused = 0;
  constructor(tag: string) { this.tagName = tag.toUpperCase(); }
  get className() { return [...this.classes].join(' '); }
  set className(v: string) { this.classes = new Set(v.split(/\s+/).filter(Boolean)); }
  get classList() {
    const c = this.classes;
    return { add: (n: string) => c.add(n), remove: (n: string) => c.delete(n), contains: (n: string) => c.has(n), toggle: (n: string, f?: boolean) => { const on = f === undefined ? !c.has(n) : f; if (on) c.add(n); else c.delete(n); return on; } };
  }
  set innerHTML(_v: string) { throw new Error('innerHTML'); }
  set outerHTML(_v: string) { throw new Error('outerHTML'); }
  insertAdjacentHTML() { throw new Error('insertAdjacentHTML'); }
  get textContent(): string { return this.tagName === '#TEXT' ? this._text : this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v: string) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = String(v); }
  get firstChild(): El | null { return this.children[0] ?? null; }
  get nextSibling(): El | null { const i = this.parentNode ? this.parentNode.children.indexOf(this) : -1; return i >= 0 ? this.parentNode!.children[i + 1] ?? null : null; }
  setAttribute(n: string, v: string) { this.attrs.set(n, String(v)); if (n === 'id') this.id = String(v); if (n === 'class') this.className = String(v); }
  getAttribute(n: string) { if (n === 'id' && this.id) return this.id; return this.attrs.has(n) ? this.attrs.get(n)! : null; }
  removeAttribute(n: string) { this.attrs.delete(n); }
  hasAttribute(n: string) { return this.attrs.has(n); }
  appendChild(c: El) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
  insertBefore(c: El, ref: El | null) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; }
  removeChild(c: El) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  replaceChild(n: El, old: El) { this.insertBefore(n, old); this.removeChild(old); return old; }
  contains(o: El | null): boolean { for (let n: El | null = o; n; n = n.parentNode) if (n === this) return true; return false; }
  private is(p: ReturnType<typeof parseCompound>): boolean {
    return (!p.tag || this.tagName === p.tag) && p.classes.every((c) => this.classes.has(c))
      && p.attrs.every(([a, v]) => (a === 'hidden' ? this.hidden || this.attrs.has('hidden') : this.attrs.has(a) && (v === undefined || this.attrs.get(a) === v)));
  }
  matches(sel: string): boolean {
    return parseSel(sel).some((chain) => {
      if (!this.is(chain[chain.length - 1]!)) return false;
      let at: El | null = this.parentNode;
      for (let i = chain.length - 2; i >= 0; i--) {
        while (at && !at.is(chain[i]!)) at = at.parentNode;
        if (!at) return false;
        at = at.parentNode;
      }
      return true;
    });
  }
  closest(sel: string): El | null { for (let n: El | null = this; n; n = n.parentNode) if (n.tagName !== '#DOCUMENT' && n.matches(sel)) return n; return null; }
  querySelectorAll(sel: string): El[] { const out: El[] = []; const walk = (n: El) => n.children.forEach((c) => { if (c.matches(sel)) out.push(c); walk(c); }); walk(this); return out; }
  querySelector(sel: string): El | null { return this.querySelectorAll(sel)[0] ?? null; }
  addEventListener(t: string, fn: Listener['fn'], capture?: boolean) { this.listeners.set(t, [...(this.listeners.get(t) ?? []), { fn, capture: capture === true }]); }
  focus() { this.focused++; }
  submit() { (this as unknown as { submitted: number }).submitted = ((this as unknown as { submitted?: number }).submitted ?? 0) + 1; }
}

export function fire(target: El, type: string, props: Record<string, unknown> = {}): FakeEvent {
  const ev: FakeEvent = { type, target, defaultPrevented: false, stopped: false, button: 0, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...props };
  const path: El[] = [];
  for (let n: El | null = target; n; n = n.parentNode) path.push(n);
  const run = (n: El, capture: boolean | null) => { for (const l of n.listeners.get(type) ?? []) { if (capture === null || l.capture === capture) l.fn(ev); } };
  for (const n of [...path].reverse().slice(0, -1)) { if (!ev.stopped) run(n, true); }
  if (!ev.stopped) run(target, null);
  for (const n of path.slice(1)) { if (!ev.stopped) run(n, false); }
  return ev;
}

export const el = (tag: string, attrs: Record<string, string> = {}, ...kids: (El | string)[]): El => {
  const e = new El(tag);
  for (const [k, v] of Object.entries(attrs)) { e.setAttribute(k, v); if (k === 'hidden') e.hidden = true; }
  for (const k of kids) { if (typeof k === 'string') e.textContent = k; else e.appendChild(k); }
  return e;
};

export function boot(src: string, build: (doc: El) => void, opts: { storage?: Record<string, string>; online?: boolean } = {}) {
  const doc = new El('#document');
  const body = new El('body');
  doc.appendChild(body);
  build(body);
  // reloj manual
  let now = 0, nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const store = new Map<string, string>(Object.entries(opts.storage ?? {}));
  const windowListeners = new Map<string, ((e: FakeEvent) => void)[]>();
  const calls: { url: string; init: Record<string, any>; body: URLSearchParams; answer(status: number, data: unknown): void; fail(): void }[] = [];
  const assigned: string[] = [];
  const submitted: El[] = [];
  const navigator = { onLine: opts.online !== false };
  const documentApi = Object.assign(doc, {
    visibilityState: 'visible',
    createElement: (t: string) => new El(t),
    createTextNode: (t: string) => { const n = new El('#text'); n._text = t; return n; },
    getElementById: (id: string) => doc.querySelector(`[id="${id}"]`),
  });
  const win: Record<string, unknown> = {
    document: documentApi, navigator, crypto: globalThis.crypto, btoa: globalThis.btoa, URLSearchParams, Uint8Array,
    getComputedStyle: () => ({}),
    location: { assign: (u: string) => assigned.push(u) },
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } },
    setTimeout: (fn: () => void, ms = 0) => { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (id: number) => { timers.delete(id); },
    addEventListener: (t: string, fn: (e: FakeEvent) => void) => { windowListeners.set(t, [...(windowListeners.get(t) ?? []), fn]); },
    fetch: (url: string, init: Record<string, any>) => new Promise((resolve, reject) => {
      calls.push({ url, init, body: new URLSearchParams(init.body), answer: (status, data) => resolve({ status, json: async () => data }), fail: () => reject(new TypeError('Failed to fetch')) });
    }),
  };
  win.window = win;
  const ctx = vm.createContext({ ...win, setTimeout: win.setTimeout, clearTimeout: win.clearTimeout });
  (ctx as Record<string, unknown>).window = ctx;
  for (const k of ['addEventListener', 'sessionStorage', 'location', 'navigator', 'crypto', 'btoa', 'fetch', 'getComputedStyle']) (ctx as Record<string, unknown>)[k] = win[k];
  new vm.Script(src).runInContext(ctx);
  const settle = async () => { for (let i = 0; i < 12; i++) { await Promise.resolve(); await new Promise((r) => setImmediate(r)); } };
  return {
    doc: documentApi, calls, assigned, submitted, store, navigator, windowListeners,
    emitWindow: (t: string) => (windowListeners.get(t) ?? []).forEach((fn) => fn({ type: t } as FakeEvent)),
    advance: async (ms: number) => {
      await settle();
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); now = Math.max(now, due[1].at); due[1].fn(); await settle();
      }
      now = end; await settle();
    },
    settle,
  };
}
