/**
 * Lit le corps JSON d'une requête en comptant les octets, et s'arrête à la
 * borne — 12/12/2026, pour la route de vérification des tentatives incertaines.
 *
 * ⚠️ MÊME ALGORITHME QUE `lireCorpsBorne` DE
 * `app/api/student/analyse-photo/route.ts` (correction A-P3-12) : l'en-tête
 * `content-length` est déclaratif et absent en transfert fragmenté, donc on
 * lit le flux et on abandonne dès le dépassement. La copie locale de la route
 * d'analyse n'a pas été déplacée ici dans ce lot, pour ne pas toucher à un
 * fichier dont plusieurs assertions lisent le texte — à confirmer : la fondre
 * dans ce module lors d'un lot de nettoyage.
 */
export async function lireCorpsJsonBorne(
  request: Request,
  maxOctets: number,
): Promise<unknown | "trop_volumineux" | "illisible"> {
  const annonce = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(annonce) && annonce > maxOctets) return "trop_volumineux";

  const flux = request.body;
  if (flux === null) return "illisible";

  const lecteur = flux.getReader();
  const morceaux: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await lecteur.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxOctets) {
        await lecteur.cancel().catch(() => undefined);
        return "trop_volumineux";
      }
      morceaux.push(value);
    }
  } catch {
    return "illisible";
  }

  const tampon = new Uint8Array(total);
  let position = 0;
  for (const morceau of morceaux) {
    tampon.set(morceau, position);
    position += morceau.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(tampon));
  } catch {
    return "illisible";
  }
}
