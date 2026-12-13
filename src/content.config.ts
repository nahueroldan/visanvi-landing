import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const httpsUrl = z.url().refine((u) => u.startsWith('https://'), 'Debe ser https');
const item = z.object({ title: z.string(), text: z.string() });

// Todo el contenido editable vive en src/content/site/{es,en}.json
const site = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/site' }),
  schema: z.object({
    // Fuente única de marca: identidad, JSON-LD, theme-color y copyright
    brand: z.object({ name: z.string(), jobTitle: z.string(), knowsAbout: z.array(z.string()), themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/), copyrightHolder: z.string() }),
    meta: z.object({ title: z.string(), description: z.string(), ogAlt: z.string() }),
    a11y: z.object({ skip: z.string(), nav: z.string(), switchLang: z.string(), menu: z.string() }),
    nav: z.object({ ai: z.string(), services: z.string(), process: z.string(), budget: z.string(), faq: z.string(), contact: z.string(), projects: z.string(), leadership: z.string() }),
    hero: z.object({
      eyebrow: z.string(),
      title: z.string(),
      subtitle: z.string(),
      cta: z.string(),
      ctaNote: z.string(),
      proof: z.string(),
    }),
    icons: z.object({ whatsapp: z.string(), linkedin: z.string(), email: z.string() }),
    ai: z.object({
      heading: z.string(),
      intro: z.string(),
      flowTitle: z.string(),
      flow: z.array(item),
      toolsTitle: z.string(),
      tools: z.array(z.object({ name: z.string(), icon: z.string() })),
      chips: z.array(z.string()),
    }),
    ctas: z.object({ services: z.string(), leadership: z.string(), process: z.string(), faq: z.string() }),
    leadership: z.object({ heading: z.string(), intro: z.string(), items: z.array(item) }),
    services: z.object({ heading: z.string(), items: z.array(item.extend({ tags: z.array(z.string()) })) }),
    projects: z.object({ heading: z.string() }),
    terminal: z.object({ title: z.string(), lines: z.array(z.object({ cmd: z.string(), out: z.string() })) }),
    tagline: z.string(),
    timeline: z.object({ heading: z.string(), intro: z.string(), deliverableLabel: z.string(), items: z.array(item.extend({ deliverable: z.string() })) }),
    companies: z.object({ title: z.string(), pause: z.string(), play: z.string(), items: z.array(z.object({ name: z.string(), logo: z.string().startsWith('/logos/').optional() })) }),
    methodology: z.object({
      heading: z.string(),
      intro: z.string(),
      tracks: z.array(z.object({ title: z.string(), subtitle: z.string(), items: z.array(z.string()) })),
      adjustNote: z.string(),
    }),
    budget: z.object({
      heading: z.string(),
      intro: z.string(),
      models: z.array(item),
      exampleTitle: z.string(),
      exampleNote: z.string(),
      currency: z.string(),
      rate: z.number().positive(),
      // true: el ejemplo de presupuesto arranca colapsado
      collapsed: z.boolean(),
      rows: z.array(z.object({ label: z.string(), hours: z.number().positive() })),
      conceptLabel: z.string(),
      hoursLabel: z.string(),
      totalLabel: z.string(),
      unitLabel: z.string(),
      cta: z.string(),
      mailSubject: z.string(),
    }),
    faq: z.object({ heading: z.string(), items: z.array(z.object({ q: z.string(), a: z.string() })) }),
    contact: z.object({
      heading: z.string(),
      text: z.string(),
      mailSubject: z.string(),
      email: z.email(),
      whatsapp: httpsUrl,
      linkedin: httpsUrl,
    }),
    privacy: z.object({
      title: z.string(),
      updated: z.string(),
      back: z.string(),
      sections: z.array(item),
    }),
    footer: z.object({ rights: z.string(), privacy: z.string() }),
  }),
});

// Un archivo .md por proyecto y por idioma en src/content/projects/
const projects = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/projects' }),
  schema: z.object({
    lang: z.enum(['es', 'en']),
    order: z.number().default(0),
    title: z.string(),
    summary: z.string(),
    stack: z.array(z.string()),
    link: httpsUrl.optional(),
  }),
});

export const collections = { site, projects };
