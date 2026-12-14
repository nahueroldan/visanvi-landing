// DOM mínimo en memoria para probar public/admin-live.js sin agregar dependencias (jsdom). Solo implementa lo que el
// script usa. Los selectores admitidos son `[atributo]`.
export class FakeText { nodeType = 3; constructor(public data: string) {} get textContent() { return this.data; } }
export class FakeEl {
  nodeType = 1;
  attrs = new Map<string, string>();
  childNodes: (FakeEl | FakeText)[] = [];
  parent: FakeEl | null = null;
  listeners: Record<string, (() => void)[]> = {};
  classes = new Set<string>();
  hidden = false;
  value = '';
  animations: unknown[] = [];
  constructor(public tagName: string, attrs: Record<string, string> = {}) { for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v); }
  get className() { return [...this.classes].join(' '); }
  set className(v: string) { this.classes = new Set(v.split(/\s+/).filter(Boolean)); }
  classList = {
    add: (c: string) => { this.classes.add(c); },
    toggle: (c: string, on?: boolean) => { if (on ?? !this.classes.has(c)) this.classes.add(c); else this.classes.delete(c); },
    contains: (c: string) => this.classes.has(c),
  };
  get firstChild() { return this.childNodes[0] ?? null; }
  get textContent(): string { return this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(v: string) { this.childNodes = v === '' ? [] : [new FakeText(String(v))]; }
  get children() { return this.childNodes.filter((n): n is FakeEl => n instanceof FakeEl); }
  appendChild<T extends FakeEl | FakeText>(n: T) { if (n instanceof FakeEl) n.parent = this; this.childNodes.push(n); return n; }
  removeChild<T extends FakeEl | FakeText>(n: T) { this.childNodes = this.childNodes.filter((c) => c !== n); return n; }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  setAttribute(k: string, v: string) { this.attrs.set(k, String(v)); }
  addEventListener(type: string, fn: () => void) { (this.listeners[type] ??= []).push(fn); }
  fire(type: string) { for (const fn of this.listeners[type] ?? []) fn(); }
  animate(frames: unknown) { this.animations.push(frames); return {}; }
  private all(): FakeEl[] { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel: string): FakeEl[] { const a = /^\[([\w-]+)\]$/.exec(sel)?.[1]; if (!a) throw new Error(`selector no soportado: ${sel}`); return this.all().filter((e) => e.attrs.has(a)); }
  querySelector(sel: string): FakeEl | null { return this.querySelectorAll(sel)[0] ?? null; }
}

export function fakeDocument(root: FakeEl) {
  return {
    querySelector: (s: string) => root.querySelector(s),
    getElementById: (id: string) => [root, ...root.querySelectorAll('[id]')].find((e) => e.getAttribute('id') === id) ?? null,
    createElement: (tag: string) => new FakeEl(tag.toUpperCase()),
    createTextNode: (t: string) => new FakeText(t),
  };
}
