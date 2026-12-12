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
