/// <reference path="../.astro/types.d.ts" />

declare namespace App {
  interface Locals {
    /** Admin autenticada; la completa el middleware en /admin y /api/admin. */
    user?: { email: string; tokenHash: string; /** Nombre de pila para saludar, si la sesión lo trae. */ name?: string };
  }
}
