/**
 * Substituts de `@/hooks/useSupabaseMyAccess` et `@/hooks/useSupabaseAccessType`.
 * L'état est lu dans `window.__ACCES`, posé par le test AVANT le montage : un
 * même bundle joue le compte standard, l'abonnement expiré et le compte
 * « programme seul ». Le menu burger et la barre lisent les mêmes substituts,
 * comme ils lisent les mêmes hooks en production.
 */
type Acces = { type: "coaching" | "programme_seul"; autorise: boolean | null };

function acces(): Acces {
  return (globalThis as unknown as { __ACCES?: Acces }).__ACCES ?? { type: "coaching", autorise: true };
}

export function useSupabaseMyAccess() {
  const { autorise } = acces();
  return {
    ready: true,
    active: true,
    studentId: "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa",
    status: autorise === null ? null : { allowed: autorise },
    assignedTemplate: null,
    payAssignedTemplate: async () => ({ url: null, error: null }),
  };
}

export function useSupabaseAccessType() {
  return acces().type;
}
