// Links de WhatsApp: número solo con dígitos y mensaje precargado codificado.
export function waLink(phone: string, message?: string): string {
  const digits = phone.replace(/\D/g, '');
  const base = `https://wa.me/${digits}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

// Reemplaza {clave} por su valor; si falta la clave deja el texto tal cual.
export function fillTemplate(tpl: string, values: Record<string, string>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
}
