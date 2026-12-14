import { NextResponse } from "next/server";

import {
  analysePhotoPayloadSchema,
  BASE64_MAX_OCTETS,
  COTE_MAX,
  COTE_MIN,
  octetsDepuisBase64,
} from "@/lib/api/schemas/analyse-photo";
import { analyseConfiguree, analyserPhotoRepas } from "@/lib/anthropic/analyse-photo";
import {
  messageEchecAnalyse,
  statutPourEchec,
  type CodeEchecAnalyse,
} from "@/lib/nutrition/analyse-photo-contrat";
import {
  coutEstime,
  detailsRefusJsonb,
  jetonsVisuels,
} from "@/lib/nutrition/analyse-photo-fournisseur";
import { resoudreAliment, totalDuRepas } from "@/lib/nutrition/analyse-photo-resolution";
import { actionApresVerdict, messageVerdict } from "@/lib/nutrition/droit-analyse";
import { inspecterImage, teteDecodee } from "@/lib/nutrition/image-inspection";
import { ANALYSE_PHOTO_ELEVE } from "@/lib/security/rules";
import {
  consumeRateLimit,
  MESSAGE_INDISPONIBLE,
  rateLimitHeaders,
  refusDeLimite,
} from "@/lib/security/rate-limit";
import {
  cloturerAnalysePhoto,
  marquerAppelEmis,
  ouvrirAnalysePhoto,
  reprendreAnalysesOrphelines,
  transitionsServeurDisponibles,
} from "@/lib/supabase/analyses-photo";
import { lireAccesPhotoIa } from "@/lib/supabase/acces-photo-ia";
import { lireCandidats } from "@/lib/supabase/resolution-aliments-photo";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * ════════════════════════════════════════════════════════════════════════════
 * P3 — POST /api/student/analyse-photo
 * ════════════════════════════════════════════════════════════════════════════
 * L'unique chemin par lequel une photo de repas atteint le fournisseur d'IA.
 *
 * L'ORDRE DES CONTRÔLES EST LA SÉCURITÉ ELLE-MÊME. Chaque étape ne coûte rien
 * de plus que la précédente, et la dernière seule est payante :
 *
 *   1. client Supabase disponible ;
 *   2. utilisateur AUTHENTIFIÉ ;
 *   3. profil élève DÉRIVÉ — jamais lu du corps ;
 *   3 bis. AUTORISATION INDIVIDUELLE Photo IA (lot 2) : élève en coaching ET
 *      accès activé par son coach ou l'administrateur ;
 *   4. corps lu SOUS BORNE RÉELLE (et non sur l'en-tête annoncé), puis
 *      strictement conforme, clé d'idempotence non vide ;
 *   5. image INSPECTÉE dans ses octets : format réel et dimensions réelles ;
 *   6. cadence (quota de route, `failClosed`) ;
 *   7. reprise des tentatives orphelines de cet élève ;
 *   8. DROIT P1 — `ouvrir_analyse_photo`, transactionnel, sous verrou ;
 *   9. marquage `appel_emis` ;
 *  10. et seulement alors, l'appel au fournisseur.
 *
 * ⚠️ TOUT CE QUI SUIT L'OUVERTURE DU DROIT EST SOUS `try` — CORRECTION
 * A-P3-02. Sans cela, une exception pendant la résolution des aliments
 * laissait la tentative `running` pour toujours, et l'index unique partiel
 * rendait ce repas définitivement inanalysable.
 *
 * ⚠️ LE MARQUAGE PRÉCÈDE L'APPEL, ET SON ÉCHEC L'ANNULE — CORRECTION
 * A-P3-04. Un appel parti sans être marqué échapperait au plafond technique
 * de dépense ; mieux vaut ne pas l'émettre.
 *
 * ⚠️ `ANTHROPIC_API_KEY` N'EST JAMAIS LUE ICI. Elle ne l'est que dans
 * `lib/anthropic/analyse-photo.ts`, qui porte `server-only`.
 *
 * ⚠️ DEUX CLIENTS, ET UNE FRONTIÈRE NETTE — DÉCISION DU 11/12/2026. L'ouverture
 * du droit, les lectures et le journal passent par le client de l'élève :
 * `current_student_id()` redérive l'identité côté base, la RLS reste le
 * dernier rempart. Les trois TRANSITIONS INTERNES (marquage, clôture, reprise
 * des orphelines) passent par `lib/supabase/analyses-photo.ts`, qui les
 * confie aux fonctions `_serveur` réservées au rôle serveur, avec l'élève
 * `eleveId` dérivé ci-dessous de la session — jamais une valeur du corps.
 * L'élève ne peut donc plus les appeler lui-même.
 *
 * ⚠️ LA PHOTO N'EST NI STOCKÉE, NI JOURNALISÉE, NI PERSISTÉE EN BASE. Seuls
 * ses 4 premiers kio sont décodés, pour l'inspection des en-têtes.
 */

/** 6 Mio : le base64 est borné à 4 Mio, le reste du corps est minuscule. */
const MAX_BODY_BYTES = 6 * 1024 * 1024;

export async function POST(request: Request) {
  // 1. Le service.
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Service indisponible." }, { status: 503 });
  }

  // 2-3. L'identité, dérivée — jamais reçue.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Authentification requise." }, { status: 401 });
  }
  const { data: studentRow } = await supabase
    .from("students")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!studentRow) {
    return NextResponse.json({ error: "Aucun profil élève." }, { status: 403 });
  }
  /** L'élève, dérivé de la session. C'est LUI que reçoivent les transitions serveur. */
  const eleveId: string = studentRow.id;

  /* 3 bis. L'AUTORISATION INDIVIDUELLE — LOT 2 (13/12/2026).
   *
   * ⚠️ AVANT LE CORPS, LA CADENCE, LA REPRISE, L'OUVERTURE, LE MARQUAGE ET
   * TOUT APPEL AU FOURNISSEUR. Un élève non autorisé — aucune ligne, accès
   * désactivé, ou élève hors coaching — reçoit 403 sans qu'aucune écriture
   * n'ait lieu ni qu'aucun quota ne bouge. `ouvrir_analyse_photo` porte le
   * même contrôle en base (verdict `non_autorise`) : ce refus-ci évite de
   * lire le corps d'un élève qui ne peut pas aboutir, celui-là ferme l'appel
   * direct de la fonction par PostgREST.
   *
   * ⚠️ FERMÉ PAR DÉFAUT : une autorisation illisible rend 503, jamais un
   * passage. Les routes `/reprise` et `/resolution` ne sont PAS soumises à
   * ce contrôle (décision D-3) : elles ne déclenchent aucun appel au
   * fournisseur et servent à débloquer une tentative existante. */
  const acces = await lireAccesPhotoIa(eleveId);
  if (acces === "indisponible") {
    return NextResponse.json({ error: "Service indisponible." }, { status: 503 });
  }
  if (acces === "refuse") {
    return NextResponse.json(
      { error: messageVerdict("non_autorise"), code: "non_autorise" },
      { status: 403 },
    );
  }

  /* 4. LE CORPS, SOUS BORNE RÉELLE, ET SEULEMENT MAINTENANT.
   *
   * ⚠️ APRÈS L'AUTHENTIFICATION, ET SOUS UNE BORNE QUI N'EST PAS DÉCLARATIVE.
   * Deux exigences se rencontrent ici, et l'ordre les satisfait toutes les
   * deux : ne pas mettre en mémoire le corps d'un inconnu — propriété que
   * l'audit avait validée et qu'il ne faut pas perdre — et ne pas faire
   * confiance à `content-length`, qui est annoncé par le client et absent en
   * transfert fragmenté (correction A-P3-12). On authentifie d'abord, puis on
   * lit le flux en comptant les octets. */
  const corps = await lireCorpsBorne(request, MAX_BODY_BYTES);
  if (corps === "trop_volumineux") {
    return NextResponse.json({ error: "Image trop volumineuse." }, { status: 413 });
  }
  if (corps === "illisible") {
    return NextResponse.json({ error: "Corps de requête invalide." }, { status: 400 });
  }
  const verdictSchema = analysePhotoPayloadSchema.safeParse(corps);
  if (!verdictSchema.success) {
    return NextResponse.json({ error: "Corps de requête invalide." }, { status: 400 });
  }
  const payload = verdictSchema.data;

  // 5. L'IMAGE, DANS SES OCTETS — correction A-P3-05.
  const octets = octetsDepuisBase64(payload.imageBase64);
  if (octets > BASE64_MAX_OCTETS) {
    return refusImage("image_trop_lourde");
  }
  const constat = inspecterImage(
    teteDecodee(payload.imageBase64),
    { mime: payload.mime, largeur: payload.largeur, hauteur: payload.hauteur },
    { grandCoteMax: COTE_MAX, petitCoteMax: 1080, petitCoteMin: COTE_MIN },
  );
  if (!constat.ok) {
    /*
     * ⚠️ LE MOTIF PRÉCIS VA AU JOURNAL, PAS À L'ÉLÈVE. « format contredit la
     * déclaration » intéresse celui qui diagnostique ; l'élève a besoin de
     * savoir qu'il doit reprendre la photo.
     */
    console.error(`[AnalysePhoto] image refusée : ${constat.refus}`);
    return refusImage(
      constat.refus === "dimensions_hors_bornes" ? "dimensions_invalides" : "image_incoherente",
    );
  }

  /* 6. LA CADENCE. La clé est l'ÉLÈVE, pas l'IP : un foyer derrière une seule
   * IP ne doit pas voir deux élèves se voler leur cadence, et un changement de
   * réseau ne doit pas en offrir une neuve. */
  const decision = await consumeRateLimit(studentRow.id, ANALYSE_PHOTO_ELEVE);
  if (!decision.allowed) {
    if (decision.backend === "unavailable") {
      return NextResponse.json({ error: MESSAGE_INDISPONIBLE }, { status: 503 });
    }
    return refusDeLimite(decision, "Trop d'analyses demandées. Patientez un instant.");
  }

  /* 6 bis. LES TRANSITIONS SERVEUR DOIVENT ÊTRE POSSIBLES AVANT D'OUVRIR.
   *
   * ⚠️ SANS CLÉ SERVEUR, UNE TENTATIVE OUVERTE NE POURRAIT ÊTRE NI MARQUÉE, NI
   * CLOSE, NI REPRISE : elle resterait `running` et bloquerait le repas. On
   * refuse donc AVANT l'ouverture du droit — rien n'est écrit. */
  if (!transitionsServeurDisponibles()) {
    return NextResponse.json({ error: "Service indisponible." }, { status: 503 });
  }

  /* 7. LES ORPHELINES, AVANT D'OUVRIR — correction A-P3-02.
   *
   * ⚠️ C'EST ICI QUE LA DÉTECTION A LIEU, et nulle part ailleurs : pas de
   * tâche planifiée à surveiller, la reprise se fait là où un écran attend.
   * Idempotente, sûre en concurrence, et sans effet quand il n'y a rien.
   * L'âge minimal est fixé en SQL : la route n'en transmet aucun.
   *
   * ⚠️ SON ÉCHEC ARRÊTE LA DEMANDE — 12/12/2026, RÉSERVE R-4 DE L'AUDIT
   * INDÉPENDANT FINAL. Le résultat était ignoré : avec une clé de service
   * présente mais invalide, `transitionsServeurDisponibles()` passait, la
   * reprise échouait sans bruit, `ouvrir` réussissait (client de l'élève),
   * puis marquage, clôture et reprise échouaient tous — la tentative restait
   * `running` sans fin. La reprise est le premier appel réel sous la clé de
   * service : si elle échoue, rien n'est ouvert, rien n'est envoyé. */
  const reprise = await reprendreAnalysesOrphelines(eleveId);
  if (reprise.etat === "indisponible") {
    console.error("[AnalysePhoto] transitions serveur indisponibles : aucune tentative ouverte.");
    return NextResponse.json(
      { error: "Service indisponible." },
      { status: 503, headers: rateLimitHeaders(decision) },
    );
  }

  // 8. LE DROIT P1.
  const ouverture = await ouvrirAnalysePhoto(payload.consumedMealId, payload.idempotencyKey);
  if (ouverture.etat === "indisponible") {
    return NextResponse.json({ error: "Service indisponible." }, { status: 503 });
  }
  const code = ouverture.verdict.code;
  const action = actionApresVerdict(code);

  if (action === "refuser") {
    return NextResponse.json(
      { error: messageVerdict(code), code },
      { status: 409, headers: rateLimitHeaders(decision) },
    );
  }
  if (action === "resoudre") {
    /*
     * ⚠️ L'ÉTAT INCERTAIN A SON PROPRE CODE HTTP ET SON PROPRE ÉTAT D'ÉCRAN
     * — correction A-P3-01. Le confondre avec un refus serait le cul-de-sac
     * que l'audit a trouvé ; le confondre avec une analyse à relancer
     * paierait peut-être deux fois.
     */
    return NextResponse.json(
      {
        etat: "incertaine",
        code,
        analyseId: ouverture.verdict.analyseId,
        error: messageVerdict(code),
      },
      { status: 409, headers: rateLimitHeaders(decision) },
    );
  }
  const analyseId = ouverture.verdict.analyseId;
  if (analyseId === null) {
    return NextResponse.json({ error: "Service indisponible." }, { status: 503 });
  }
  if (action === "reprendre") {
    // La même clé a déjà ouvert une tentative VIVANTE : on ne rappelle pas.
    return NextResponse.json(
      { etat: "deja_lancee", analyseId },
      { status: 202, headers: rateLimitHeaders(decision) },
    );
  }

  // ════ À partir d'ici, une tentative `running` existe. Tous les chemins de
  // ════ sortie passent par une clôture, exception comprise.
  /*
   * ⚠️ LE MARQUAGE A-T-IL ÉTÉ TENTÉ ? — 12/12/2026. `fetch` n'est invoqué
   * qu'après le retour à `true` du marquage. Tant que ce booléen est faux,
   * aucune requête n'a pu partir : une exception est alors un échec CERTAIN,
   * pas une incertitude. Une fois vrai, le marquage a pu être validé en base
   * et l'appel a pu partir : l'issue est incertaine.
   */
  let marquageTente = false;
  try {
    /*
     * 9. LA CONFIGURATION, AVANT TOUTE CONSOMMATION — CORRECTION B-03.
     *
     * ⚠️ DÉFAUT MESURÉ AVANT CETTE CORRECTION : le marquage `appel_emis`
     * précédait la lecture de la clé. `analyserPhotoRepas` rendait
     * `configuration_absente` sans rien envoyer, mais le compteur technique,
     * lui, était déjà incrémenté. Dans l'état actuel du projet — aucune clé
     * configurée — vingt tentatives suffisaient donc à épuiser le plafond
     * technique d'un élève sans qu'un seul appel ne soit parti.
     *
     * ⚠️ `analyseConfiguree()` NE RÉVÈLE RIEN de la clé, et ne la valide pas
     * auprès du fournisseur : seul un appel réel le dirait, et un appel est
     * précisément ce qu'on refuse de dépenser ici.
     */
    if (!analyseConfiguree()) {
      const close = await cloturerAnalysePhoto({
        studentId: eleveId,
        analyseId,
        statut: "failed",
        errorCode: "configuration_absente",
      });
      if (!close) return clotureDifferee(analyseId, decision);
      return NextResponse.json(
        {
          error: messageEchecAnalyse("configuration_absente"),
          code: "configuration_absente",
          etat: "echouee",
          analyseId,
        },
        { status: 503, headers: rateLimitHeaders(decision) },
      );
    }

    /*
     * 10. L'APPEL — LE MARQUAGE EST CONFIÉ AU RENDEZ-VOUS `avantEnvoi`.
     *
     * ⚠️ CE N'EST PAS UN DÉPLACEMENT DU MARQUAGE PLUS LOIN EN AMONT, C'EST
     * L'INVERSE — correction B-03. `analyserPhotoRepas` relit le modèle,
     * relit la clé, construit et sérialise le corps JSON (un base64 de
     * plusieurs mégaoctets : ce n'est pas gratuit), PUIS appelle ce
     * rendez-vous, PUIS seulement invoque `fetch`. La fenêtre entre « l'appel
     * est compté » et « l'appel part » se réduit donc à l'invocation de
     * `fetch` elle-même.
     *
     * ⚠️ FENÊTRE RÉSIDUELLE ASSUMÉE : si le serveur meurt entre le `commit` du
     * marquage et l'écriture réseau, un appel est compté sans être parti.
     * C'est le parti pris conservateur : un plafond technique qui surcompte
     * coûte à l'élève une tentative, un plafond qui sous-compte coûte de
     * l'argent à SETH et n'a aucune borne. Elle ne peut pas être supprimée —
     * seul le fournisseur sait si l'octet est arrivé, et il ne le dira qu'à
     * la réponse. Le repas, lui, est récupéré par
     * `reprendre_analyses_orphelines_serveur` : la ligne `running` laissée
     * sans clôture repasse en `uncertain` au bout de cinq minutes si elle
     * était marquée, en `failed` (`appel_non_emis`) sinon.
     */
    let marquageRefuse = false;
    const appel = await analyserPhotoRepas({
      imageBase64: payload.imageBase64,
      mime: payload.mime,
      largeur: constat.image.largeur,
      hauteur: constat.image.hauteur,
      avantEnvoi: async () => {
        marquageTente = true;
        const marque = await marquerAppelEmis(eleveId, analyseId);
        if (!marque) marquageRefuse = true;
        return marque;
      },
    });
    /*
     * ⚠️ LE REFUS DE MARQUAGE N'EST PAS UNE PANNE FOURNISSEUR : le plafond
     * technique a parlé, et rien n'est parti. On le distingue pour que le
     * rapport d'échec ne mente pas sur la cause.
     */
    if (!appel.ok && marquageRefuse) {
      const close = await cloturerAnalysePhoto({
        studentId: eleveId,
        analyseId,
        statut: "failed",
        errorCode: "appel_non_emis",
      });
      if (!close) return clotureDifferee(analyseId, decision);
      return NextResponse.json(
        {
          error: messageEchecAnalyse("appel_non_emis"),
          code: "appel_non_emis",
          etat: "echouee",
          analyseId,
        },
        { status: 503, headers: rateLimitHeaders(decision) },
      );
    }

    if (!appel.ok) {
      /*
       * ⚠️ LE STATUT DÉPEND DE CE QU'ON SAIT DE L'APPEL, PAS DE L'ÉCHEC —
       * correction A-P3-01. `statutPourEchec` rend `uncertain` dès que
       * l'issue chez le fournisseur n'est pas établie, `failed` seulement
       * quand on est sûr qu'aucun travail n'a été facturé.
       */
      /*
       * ⚠️ UN REFUS DU MODÈLE (`modele_refus`) EST `uncertain` DEPUIS LE
       * 12/12/2026 — réserve R-1. Son `usage` et ses `stop_details` sont
       * conservés : la facturation d'un refus dépend de sa catégorie et peut
       * changer, SETH n'en décide rien. Aucune relance n'est faite ici.
       */
      const statut = statutPourEchec(appel.code);
      const close = await cloturerAnalysePhoto({
        studentId: eleveId,
        analyseId,
        statut,
        model: appel.modele,
        usage: appel.usage === null ? null : usageJsonb(appel.modele, appel.usage),
        errorCode: appel.code,
        detailsRefus: appel.detailsRefus === null ? null : detailsRefusJsonb(appel.detailsRefus),
      });
      /*
       * ⚠️ UN ÉCHEC CERTAIN NON ENREGISTRÉ NE LIBÈRE RIEN — réserve R-4. La
       * réponse « vous pouvez réessayer » mentirait : la ligne est encore
       * `running`. Une clôture `uncertain` manquée, elle, ne change pas ce
       * qu'on dit à l'élève — le repas reste bloqué dans les deux cas.
       */
      if (!close && statut === "failed") return clotureDifferee(analyseId, decision);
      return NextResponse.json(
        {
          error: messageEchecAnalyse(appel.code),
          code: appel.code,
          etat: statut === "uncertain" ? "incertaine" : "echouee",
          analyseId,
        },
        { status: 502, headers: rateLimitHeaders(decision) },
      );
    }

    // LA RÉSOLUTION, puis le calcul — par SETH, pas par le modèle.
    const libelles = appel.analyse.aliments.map((a) => a.libelle);
    const candidats = await lireCandidats(supabase, libelles);
    const aliments = appel.analyse.aliments.map((vu) =>
      resoudreAliment(
        vu,
        candidats.get(vu.libelle) ?? { parNom: [], parAlias: [], produits: [] },
      ),
    );
    const total = totalDuRepas(aliments);
    const resultat = { aliments, total, incertitudes: appel.analyse.incertitudes };

    const cout = coutEstime(appel.modele, appel.usage);
    const ecrit = await cloturerAnalysePhoto({
      studentId: eleveId,
      analyseId,
      statut: "succeeded",
      model: appel.modele,
      usage: usageJsonb(appel.modele, appel.usage),
      result: resultat,
    });
    if (!ecrit) {
      /*
       * ⚠️ LA RÉPONSE EST ARRIVÉE MAIS N'A PAS PU ÊTRE PERSISTÉE : c'est un
       * état INCERTAIN, pas un succès. On le dit à l'élève, et on ne rend pas
       * un résultat qu'aucune ligne ne porte — car l'enregistrement au
       * journal exige une analyse `succeeded` en base.
       */
      await cloturerAnalysePhoto({
        studentId: eleveId,
        analyseId,
        statut: "uncertain",
        model: appel.modele,
        usage: usageJsonb(appel.modele, appel.usage),
        errorCode: "fournisseur_etat_inconnu",
      });
      return NextResponse.json(
        {
          etat: "incertaine",
          code: "fournisseur_etat_inconnu",
          analyseId,
          error: messageEchecAnalyse("fournisseur_etat_inconnu"),
        },
        { status: 502, headers: rateLimitHeaders(decision) },
      );
    }

    return NextResponse.json(
      {
        etat: "analysee",
        analyseId,
        ...resultat,
        usage: {
          jetonsEntree: appel.usage.jetonsEntree,
          jetonsSortie: appel.usage.jetonsSortie,
          jetonsVisuelsEstimes: jetonsVisuels(constat.image.largeur, constat.image.hauteur),
        },
        cout: { usd: cout.usd, tarifFerme: cout.ferme },
      },
      { status: 200, headers: rateLimitHeaders(decision) },
    );
  } catch (erreur) {
    /*
     * ⚠️ LE FILET QUI MANQUAIT — CORRECTION A-P3-02. L'appel a été marqué
     * comme émis avant toute exception possible ici : on ne peut donc pas
     * affirmer qu'il n'a rien coûté. La tentative devient `uncertain`, le
     * repas reste bloqué — l'élève ne peut plus l'abandonner (12/12/2026) ;
     * seule une résolution serveur sur preuve le libère. Si cette clôture échoue à son
     * tour, `reprendre_analyses_orphelines_serveur` la rattrapera à la
     * demande suivante ou sur « Actualiser » (route `reprise`, 12/12/2026).
     */
    console.error("[AnalysePhoto] exception après ouverture du droit");
    void erreur;
    if (!marquageTente) {
      /*
       * ⚠️ ÉCHEC CERTAIN AVANT ENVOI — 12/12/2026. Le marquage n'a jamais été
       * tenté, donc `fetch` n'a pas été invoqué : rien n'a pu être facturé.
       * Le repas est libéré. Classer ce cas en `uncertain` bloquerait le repas
       * sans raison, et l'élève ne peut plus le débloquer lui-même.
       */
      const close = await cloturerAnalysePhoto({
        studentId: eleveId,
        analyseId,
        statut: "failed",
        errorCode: "appel_non_emis",
      });
      if (!close) return clotureDifferee(analyseId, decision);
      return NextResponse.json(
        {
          etat: "echouee",
          code: "appel_non_emis",
          analyseId,
          error: messageEchecAnalyse("appel_non_emis"),
        },
        { status: 503, headers: rateLimitHeaders(decision) },
      );
    }
    await cloturerAnalysePhoto({
      studentId: eleveId,
      analyseId,
      statut: "uncertain",
      errorCode: "fournisseur_etat_inconnu",
    });
    return NextResponse.json(
      {
        etat: "incertaine",
        code: "fournisseur_etat_inconnu",
        analyseId,
        error: messageEchecAnalyse("fournisseur_etat_inconnu"),
      },
      { status: 502, headers: rateLimitHeaders(decision) },
    );
  }
}

/**
 * Lit le corps en comptant les octets, et s'arrête à la borne.
 *
 * ⚠️ L'EN-TÊTE `content-length` EST DÉCLARATIF — CORRECTION A-P3-12. La
 * rédaction précédente le lisait puis confiait le corps à `request.json()`,
 * qui n'a aucune borne : en transfert fragmenté, il n'y a pas d'en-tête et le
 * corps entier était mis en mémoire avant que Zod n'intervienne. On lit donc
 * le flux, et on abandonne dès le dépassement.
 */
async function lireCorpsBorne(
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

/**
 * Un échec CERTAIN que la base n'a pas pu enregistrer — 12/12/2026, R-4.
 *
 * ⚠️ AUCUN CODE D'ÉCHEC DANS LA RÉPONSE, À DESSEIN : sans `code`,
 * `lireReponseAnalyse` rend `indisponible`, et l'écran RELIT la base au lieu
 * de croire la réponse. Il y trouve la tentative `running`, donc l'attente
 * avec « Actualiser », qui demande la reprise serveur. Après cinq minutes,
 * celle-ci libère le repas si `appel_emis` est faux, le bloque sinon — sans
 * jamais appeler le fournisseur.
 */
const MESSAGE_CLOTURE_DIFFEREE =
  "L'analyse n'a pas abouti et son état n'a pas pu être enregistré. Actualisez dans quelques minutes.";

function clotureDifferee(analyseId: string, decision: Parameters<typeof rateLimitHeaders>[0]) {
  console.error("[AnalysePhoto] échec certain non enregistré : tentative laissée running, reprise serveur.");
  return NextResponse.json(
    { error: MESSAGE_CLOTURE_DIFFEREE, analyseId },
    { status: 503, headers: rateLimitHeaders(decision) },
  );
}

/** Refus d'image : message pour l'élève, code nommé pour le journal. */
function refusImage(code: CodeEchecAnalyse) {
  return NextResponse.json({ error: messageEchecAnalyse(code), code }, { status: 400 });
}

/**
 * L'usage, sous la forme écrite dans `meal_photo_analyses.usage`.
 *
 * ⚠️ DES JETONS, PAS UNE IMAGE. Ce jsonb est la seule trace durable de
 * l'appel : il contient des nombres et le nom du modèle, jamais le base64 ni
 * un extrait de la photo.
 */
function usageJsonb(
  modele: string,
  usage: { readonly jetonsEntree: number; readonly jetonsSortie: number },
) {
  return {
    model: modele,
    input_tokens: usage.jetonsEntree,
    output_tokens: usage.jetonsSortie,
  };
}
