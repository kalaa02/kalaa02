# PharmaFlow — Gestion de pharmacie (V1)

Application web progressive (PWA) **offline-first** de gestion d'une pharmacie de quartier,
conçue à partir du *Dossier de spécifications fonctionnelles et techniques — V1*.

React 19 · TypeScript strict · Tailwind CSS 4 · Vite · Vitest

## Démarrer

```bash
cd pharmacie
npm install
npm run dev      # http://localhost:5173
npm test         # tests des règles métier (FEFO, conversions, idempotence, RBAC…)
npm run build    # build de production dans dist/
```

Connexion : choisir un **compte de démonstration** (Responsable ou Opérateur) sur l'écran d'accueil,
ou saisir l'e-mail d'un compte démo avec n'importe quel mot de passe (≥ 4 caractères).
Les données de démonstration sont **fictives** et peuvent être réinitialisées dans *Administration → Sauvegarde*.

## Écrans

| Module | Contenu |
| --- | --- |
| Tableau de bord | KPI du jour, CA 30 jours, alertes actionnables, top produits, situation financière |
| Vendre (`F2`) | Recherche instantanée, douchette USB, scan caméra, boîte/plaquette/unité, lots FEFO affichés, rendu monnaie, reçu imprimable / WhatsApp, vente sans stock réservée au responsable avec justification |
| Historique ventes | Ventes verrouillées, annulation par contre-opération, retour client validé par le responsable |
| Produits | Catalogue filtrable, fiche produit (lots, mouvements, historique des prix, consommation), détection de doublons, multi-codes-barres, alias |
| Stock & lots | Valeur par emplacement, transferts (double mouvement lié), ajustements motivés, péremptions, archivage des périmés, journal |
| Achats & fournisseurs | Factures brouillon → validation atomique (lots + entrées), contrôle du total, paiements partiels, dettes, **lecture IA de facture** avec niveau de confiance et validation humaine |
| Dépenses & caisse | Dépenses par catégorie, solde théorique, comptage physique, écart justifié, clôture tracée |
| Inventaires | Sessions par emplacement / catégorie / complet, scan, comptage aveugle, justification des écarts, clôture avec ajustements |
| Réapprovisionnement | Suggestions seuil + consommation, comparaison des prix fournisseurs, réquisition PDF / WhatsApp |
| Rapports | CA & marge, stock, dépenses, achats & dettes, registre des produits contrôlés — export CSV (Excel) |
| Notifications, Présence, Administration | Lu / non lu / traité ; pointage ; utilisateurs, paramètres, journal d'audit, sauvegarde / restauration |

## Factures fournisseurs : lecture et import

- **Lire des factures** (Achats) : PDF (même de plusieurs pages et plusieurs factures) ou photos choisis dans le téléphone (fichiers, galerie, WhatsApp) ou pris avec l'appareil photo. La lecture est faite **sur l'appareil**, gratuitement (pdf.js pour les PDF texte, Tesseract pour les scans et photos). Chaque ligne est contrôlée par « quantité × prix = total ». Le lecteur se télécharge (~2 Mo) à la première utilisation.
- **Importer** (Responsable) : fichier JSON `pharmaflow-invoices/1` de factures déjà transcrites. Crée les fournisseurs, les produits manquants (catégorie « À classer », **sans prix de vente**) et les factures **en brouillon**. Rien n'entre en stock avant la validation (RG-014) ; un ré-import ne crée pas de doublon.
- Brouillon : remise globale (répartie au prorata sur le coût des lots), montant payé à la réception (enregistré comme paiement à la validation), lignes signalées « à vérifier », date de péremption applicable à toutes les lignes vides, saisie du prix de vente des nouveaux produits.
- Un produit sans prix de vente ne peut pas être vendu ; un produit jamais reçu ne déclenche pas d'alerte de rupture.
- **Administration → Sauvegarde → Démarrer avec les vraies données** efface la démo de l'appareil et repart d'une pharmacie vide.

## Ajouter des produits et vendre

- **Nouveau produit** : seul le nom est obligatoire. On choisit le conditionnement (boîte de plaquettes, boîte d'unités, ou une seule unité), le prix pour l'unité de son choix (les autres prix sont calculés), le code-barres (caméra ou douchette) et, si besoin, le **stock déjà en rayon** (quantité, péremption, prix d'achat). Changer le conditionnement d'un produit qui a du stock (ex. reçu « à la boîte », vendu ensuite à la plaquette) convertit le stock, les lots et l'historique.
- **Modifier dans la liste** (page Produits) : sans ouvrir la fiche, on change la forme (avec « + Nouvelle forme… »), le conditionnement, la catégorie, le prix et l'unité de vente, la péremption et le stock vendable. Chaque case s'enregistre en la quittant ; un changement de stock crée un ajustement tracé.
- **Prix au rabais** (facultatif, dans la fiche ou dans la liste) : à la caisse, chaque article du panier propose « Prix normal » ou « Rabais » ; le vendeur choisit. La vente garde le prix normal en mémoire pour comparaison.
- Dans la liste, la catégorie se change au menu déroulant, avec « + Nouvelle catégorie… » et « Renommer / gérer les catégories… ».
- **Couleurs d'urgence**, les mêmes partout : rouge = lot périmé en stock, violet = rupture, orange = péremption proche, jaune = sous le seuil, vert-jaune = bientôt au seuil (≤ 1,5 × seuil), vert = en stock, indigo = surstock (> 5 × seuil) (bleu = dette fournisseur, bleu-vert = réquisition). Onglets « Périmés » et « Péremption proche » dans la liste des produits.
- **Prix d'achat et marge** dans la liste des produits (prix du dernier lot reçu, ou prix de référence saisi dans « Modifier dans la liste ») ; la réquisition est chiffrée au prix d'achat.
- **Factures fournisseurs en tableau** : une ligne par produit (unité, quantité, prix d'achat, prix de vente, marge, péremption, lot, montant). Remise en % calculée automatiquement (ou montant de la facture). Paiement : payée totalement, acompte ou à crédit, en espèces, virement, chèque ou mobile money. Bouton « + » pour créer un fournisseur.
- **Paiements fournisseurs = dépenses** : chaque paiement (à la réception, depuis une facture, « Payer » un fournisseur, ou une dépense « Paiement fournisseur ») s'ajoute au total des dépenses et réduit la dette ; onglet « Payé par mois » par fournisseur. Seuls les paiements en espèces sortent de la caisse.
- Le Responsable peut **modifier une dépense** et **modifier un fournisseur**.
- **Fiche produit** (repris du formulaire « Saisie Excel Médicaments ») : principe actif (avec alerte si un autre produit a le même), dépôt de provenance (fournisseur habituel, filtre dans la liste), catégorie proposée automatiquement, photo de la boîte, bouton « Lire la boîte » (photo → nom, dosage, péremption MM/AAAA, lot ; lecture sur l'appareil).
- **Doublons et recherche intelligente** : les noms des grossistes sont analysés (nom, dosage, forme, conditionnement, principe actif entre parenthèses). Un même produit écrit autrement est regroupé à l'import (l'autre nom devient un alias) ; les cas douteux sont signalés, et l'onglet Produits → « Doublons ? » liste ceux à fusionner. La recherche (liste, caisse, recherche globale) tolère abréviations, fautes de frappe, dosage écrit autrement (« 1g » = « 1000 mg ») et trouve le principe actif et les alias.
- **Import de factures anciennes** : mode « Historique, sans stock » (prix d'achat de référence, dépôt, totaux et paiements enregistrés, stock inchangé), « Déjà payées » (paiement au jour de la facture, sans dépense), prix de vente des nouveaux produits = achat + marge (30 % par défaut, arrondi). Conditionnement lu dans le nom (« 10*10 CES » → boîte de 10 plaquettes de 10). Une remise notée dans la colonne Note (« Remise 5 % ») est appliquée à sa facture.
- **Mise à jour de l'APK sans réinstaller** : à chaque publication, le site publie aussi l'application en zip (`updates/latest.json`). L'APK la télécharge en arrière-plan et l'applique au démarrage suivant (ou tout de suite : Équipe & réglages → Rechercher une mise à jour). Retour automatique à la version précédente si la nouvelle ne démarre pas. Un nouvel APK n'est nécessaire que si un module Android natif change.
- **Molécules** (Produits & stock → Molécules) : seuil d'alerte commun aux noms commerciaux d'une même molécule (principe actif + dosage + forme), spécialités (« (EUROP) », marques d'origine) à part des génériques. Alerte « à commander » sur le stock total du groupe ; chaque nom garde son seuil. Seuil calculé sur 10 jours ou saisi à la main. Principes actifs proposés pour les produits existants (à confirmer) et remplis à l'import. Minimum de produits en stock par catégorie. Le réapprovisionnement propose la commande sur le nom le plus vendu du groupe.
- **État du stock (Excel)** (Produits → État du stock, ou Rapports → Stock) : une ligne par lot avec quantité, forme à la vente, PAU, PAT, PVU, PVT, marge, date d'expiration, catégorie, dépôt, molécule, statut, observation et dernière mise à jour ; filtres sur l'en-tête et feuille « Résumé » par catégorie. Sur l'APK, le fichier s'ouvre dans « Partager » (WhatsApp, Drive…).
- **Dernière mise à jour** de chaque produit (fiche, entrée ou sortie de stock) dans la liste et sur la fiche.
- **Inventaire guidé** (Inventaires → Inventaire guidé) : tout le catalogue, par lettre, dépôt ou catégorie ; scanner une boîte ouvre le produit (code inconnu → associé au produit choisi) ; boîtes / plaquettes / unités et une ligne par péremption ; le stock devient celui compté ; feuille à imprimer et feuille Excel.
- **Marges et seuils** (Équipe & réglages → Paramètres) : marge par défaut, par forme et par catégorie (catégorie prioritaire) pour les prix proposés ; seuils d'alerte automatiques = N jours de consommation (10 par défaut).
- **Fusion guidée des doublons** (Produits → Doublons ? → Fusion guidée) : deux produits côte à côte, « Garder celui-ci » ou « Produits différents » (plus proposés).
- **Achat ville** : sortie de caisse catégorie « Achat ville » ; la facture achetée avec cet argent est marquée « Payée par Achat ville » (pas de dette, pas de deuxième dépense). Achats → onglet « Achat ville » : chaque jour, sorties comparées aux factures, écarts en rouge.
- **Import Excel des factures** : plusieurs factures par fichier (Fournisseur + N° facture), plusieurs feuilles (« Toutes les feuilles »), colonnes Remise %, Remise (FC), TVA %, Total facture ; tableau de contrôle des totaux avant import. Chaque import affiche le format exact du fichier attendu, avec un modèle à télécharger.
- **Correction des ventes** (Responsable) : « Corriger la vente » change produit, unité, quantité ou prix ; l'ancienne vente est annulée (stock réintégré) et remplacée au même jour, au nom du même vendeur.
- **Notifications** : les plus urgentes d'abord, 15 affichées ; une notification vue passe dans « Lues » ; seules les 15 dernières traitées sont gardées. Alerte « Réquisition du jour » à l'heure réglée dans Équipe & réglages (17:00 par défaut).
- **Fusionner / supprimer** : cocher deux produits saisis en double, puis « Fusionner » : le stock, les lots, les ventes, les factures et les codes-barres passent sur le produit gardé (quantités converties si le conditionnement diffère). « Supprimer » retire une fiche mal saisie qui n'a encore ni stock ni historique.
- **À la caisse**, plusieurs façons d'ajouter un article :
  - recherche par nom, avec quantité et unité : « 2 plq paracétamol », « doliprane x3 ». Une faute de frappe propose les produits proches ;
  - douchette USB ou Bluetooth ;
  - caméra en **scan continu** (un article après l'autre), photo du code, ou code tapé à la main. Le lecteur du navigateur est utilisé s'il existe, sinon le lecteur ZXing embarqué (hors ligne, iPhone compris) ;
  - sans recherche, les produits les plus vendus s'affichent en premier.
- **Code-barres inconnu** : le Responsable crée le produit avec ce code, ou associe le code à un produit existant.

## Import de tableaux (Excel, CSV, copier-coller)

Le bouton **Importer Excel** se trouve dans Produits, Historique des ventes, Achats (Responsable) et Dépenses & caisse. Formats acceptés : .xlsx, .xls, .ods, .csv, ou des cellules copiées dans Excel et collées dans l'application.

- Les colonnes sont reconnues d'après leur titre (« Désignation », « Qté », « PU », « Date de péremption »…) et peuvent être réassociées à la main. Un **modèle Excel** est téléchargeable pour chaque type.
- Avant tout enregistrement, un **aperçu** contrôle chaque ligne : dates, montants, produit retrouvé dans le catalogue (sélection possible), stock, jour déjà clôturé, doublons. Les lignes en erreur ne sont pas importées.
- **Produits** : création ou mise à jour (même code-barres ou même nom), avec conditionnement, prix et stock initial.
- **Ventes** : une vente par jour, au montant du tableau ; le stock sort en FEFO.
- **Factures** : regroupées par fournisseur et numéro, elles arrivent en brouillon. Une option valide directement celles qui sont complètes.
- **Dépenses** : la catégorie est reconnue, et une dépense déjà enregistrée n'est pas importée deux fois.

## Synchronisation entre téléphones (Firebase)

- Projet Firebase gratuit (offre Spark). La configuration se trouve dans `src/data/firebaseConfig.ts` ; elle n'est pas secrète. Les règles de sécurité sont dans `firestore.rules`, à publier dans la console Firebase. Le bouton **Copier les règles** (Administration → En ligne) les copie.
- **Mise en ligne** (une seule fois, depuis le téléphone de la pharmacie) : Administration → En ligne → Mettre en ligne. Le compte du Responsable devient propriétaire, tous les comptes deviennent membres et les données sont envoyées.
- **Collègues** : ils sont invités dans Utilisateurs. Sur leur téléphone, « Première connexion sur ce téléphone » crée leur mot de passe en ligne et télécharge les données. Un e-mail non invité est refusé.
- **Fonctionnement** :
  - chaque objet est un document `pharmacies/main/<collection>/<id>` horodaté par le serveur ;
  - seuls les objets modifiés sont envoyés (partage structurel d'immer) ;
  - chaque appareil ne lit que ce qui a changé depuis sa dernière réception ;
  - les soldes de stock sont recalculés à partir des mouvements, donc deux ventes simultanées ne s'écrasent jamais ;
  - hors ligne, Firebase garde les écritures et les envoie au retour du réseau.
- **Test local** : avec `localStorage['pharmaflow.emulator'] = '1'`, l'application utilise les émulateurs Firebase (auth sur le port 9099, Firestore sur le port 8080).

## Application Android (APK)

L'APK est fait avec Capacitor : le même code que la version web, embarqué dans l'application
(dossier `android/`, configuration `capacitor.config.ts`). Il fonctionne hors ligne dès l'installation.

Construire : Node 24 ou plus, JDK 21 et le SDK Android (`ANDROID_HOME`), puis

```
npm ci
npm run apk   # → android/app/build/outputs/apk/debug/app-debug.apk
```

* L'APK embarque le code du moment : après une modification, il faut reconstruire et réinstaller l'APK
  (la version web, elle, se met à jour seule).
* **APK officiel** : construit et signé par GitHub Actions (`.github/workflows/apk-pharmacie.yml`) à chaque
  modification de main, publié sur https://github.com/kalaa02/kalaa02/releases/download/apk/PharmaFlow.apk.
  Il remplace la version installée sans désinstaller. La clé de signature n'est jamais dans le dépôt :
  secrets `ANDROID_KEYSTORE_BASE64` et `ANDROID_KEYSTORE_PASSWORD` (Settings → Secrets and variables → Actions).
  Gardez une copie de la clé : sans elle, aucun APK ne pourra plus remplacer celui installé.
* Un APK construit avec `npm run apk` (clé de débogage) ne peut pas remplacer l'APK officiel, et inversement.
* Ses données locales sont séparées de celles de la version web installée depuis le navigateur.

## Architecture

```
src/
  domain/      types (modèle §16), règles pures : FEFO, conversions, péremption, réappro
  data/        services métier atomiques + RBAC deny-by-default, store local-first, jeu de démo
  components/  design system (palette §21.2), graphiques SVG, scanner caméra
  features/    un fichier par écran
  tests/       tests Vitest des règles normatives (RG-001 à RG-008…)
```

* Chaque mutation passe par `act()` : copie de l'état, exécution du service, validation, puis
  enregistrement — une erreur métier n'écrit **rien** (atomicité).
* Toutes les quantités sont stockées en unité canonique (RG-003) ; les transactions validées sont
  immuables et corrigées par contre-écriture (RG-005, RG-012).
* Mode hors ligne : bouton « En ligne / Hors ligne » dans l'en-tête (ou coupure réseau réelle) ;
  les ventes sont mises en file avec un `operationId` idempotent puis synchronisées au retour.

## Limites de cette version (à brancher pour la production)

* **Persistance locale** (localStorage du navigateur) : la couche Firebase (Auth, Firestore, règles
  de sécurité testées par émulateur, Cloud Functions) prévue au §26 reste à connecter derrière
  les services existants. L'authentification actuelle est une **démo** sans vérification de mot de passe.
* **Lecture IA de facture** : l'analyse est faite localement sur le texte collé ; l'appel à un service
  OCR/IA côté serveur reste à brancher.
* **E-mail / WhatsApp** : les notifications sont internes à l'application ; le partage WhatsApp passe
  par un lien `wa.me`. Les exports « Excel » sont des CSV compatibles Excel.
* Les obligations réglementaires des produits contrôlés doivent être validées localement (§23).
