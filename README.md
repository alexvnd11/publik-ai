# Publik AI — kit de démarrage

Ce dossier est un **socle technique**, pas encore un service prêt à vendre au public. Il contient :
- création de compte / connexion avec mots de passe hachés ;
- sessions persistées dans SQLite ;
- génération de textes via l'API OpenAI Responses (clé conservée côté serveur) ;
- historique des générations ;
- création d'une session Stripe Checkout pour des abonnements ;
- webhook Stripe avec vérification de signature.

## Prérequis
- Node.js 20 ou plus récent
- Une clé API OpenAI (facturation API distincte de ChatGPT)
- Un compte Stripe et deux prix récurrents créés dans Stripe

## Installation locale
1. Décompresser le dossier.
2. Dans un terminal, ouvrir le dossier `publik-ai-starter`.
3. Lancer `npm install`.
4. Copier `.env.example` vers `.env`.
5. Remplir `SESSION_SECRET`, `OPENAI_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PLUS`, `STRIPE_PRICE_BUSINESS`, `STRIPE_WEBHOOK_SECRET`, `APP_URL`.
6. Lancer `npm start`.
7. Ouvrir http://localhost:3000.

## Stripe
Dans Stripe, créer deux produits avec des prix mensuels récurrents. Copier les identifiants `price_...` dans les variables correspondantes.
Créer un endpoint webhook vers `https://VOTRE-DOMAINE/api/stripe/webhook` et activer au minimum :
- `checkout.session.completed`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Copier le secret `whsec_...` dans `STRIPE_WEBHOOK_SECRET`.
Tester d'abord avec les clés et cartes de test Stripe. Ne jamais utiliser de vraies cartes pendant les essais.

## IA
Le serveur utilise `client.responses.create(...)` via le SDK OpenAI. Configurez `OPENAI_API_KEY` côté serveur seulement. Ne mettez jamais cette clé dans `public/`, le navigateur ou un dépôt Git.
Modèle par défaut : `gpt-6.3-astra`, modifiable avec `OPENAI_MODEL`.

## Avant toute mise en production — indispensable
Ce kit ne doit pas être exposé tel quel à de vrais clients avant :
- HTTPS obligatoire et `SESSION_SECRET` aléatoire robuste ;
- politique de confidentialité, conditions générales, mentions légales et politique cookies adaptées au droit français/UE ;
- gestion RGPD : durée de conservation, suppression/export de compte, base légale, sous-traitants, information sur l'IA ;
- protection CSRF adaptée à l'architecture, validation stricte, journalisation et surveillance ;
- quotas par formule et contrôle serveur des droits Premium (actuellement les boutons checkout existent, mais les quotas/entitlements doivent être renforcés) ;
- traitement complet des événements Stripe, gestion des paiements échoués, annulations, remboursements et factures ;
- tests de sécurité, sauvegardes, monitoring et procédure de support ;
- tests réels de bout en bout.

La version actuelle ne publie pas automatiquement sur les réseaux sociaux. Elle ne contient pas non plus de vérification d'adresse e-mail ni de récupération de mot de passe.

## Coûts
Le code est fourni sans frais, mais les appels API IA, l'hébergement, le nom de domaine et les frais de paiement peuvent coûter de l'argent. Aucun revenu n'est garanti.
