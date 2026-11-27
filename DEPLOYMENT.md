# ASTRATRADE AI — Guide de déploiement PWA & Supabase

## 1. Prérequis Production PWA (Android, iOS, Ordinateur)
- Hébergez l’application en **HTTPS** (obligatoire pour l’installation PWA sur Android/iOS et l’enregistrement du Service Worker).
- Points d’entrée :
  - Portail Client : `https://votre-domaine/` (`index.html`)
  - Portail Administrateur : `https://votre-domaine/admin.html` (`admin.html`)

## 2. Configuration Supabase (Base de données, Auth & RLS)
1. Créez un projet sur Supabase.
2. Exécutez le script [`supabase/schema.sql`](./supabase/schema.sql) dans l’éditeur SQL de Supabase.
3. Dans **Authentication → Users**, créez votre compte administrateur, puis attribuez-lui le rôle serveur dans `app_metadata` (via SQL ou CLI, jamais via `user_metadata`) :
   ```sql
   update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role":"admin"}'::jsonb
   where email = 'admin@astratrade.ai';
   ```
4. Activez l’authentification multifacteur (**MFA / TOTP**) sur le compte administrateur.
5. *(Recommandé pour la synchronisation instantanée Admin ↔ Client)* Activez Supabase Realtime dans **SQL Editor** :
   ```sql
   alter publication supabase_realtime add table public.pwa_config, public.subscriptions, public.payments, public.signals;
   ```
6. Renseignez `SUPABASE_URL` et `SUPABASE_ANON_KEY` (clé publique uniquement) dans [`js/config.js`](./js/config.js).
   - **Ne jamais** placer la clé `service_role` dans `js/config.js` ou dans le code client.

## 3. Déploiement des Edge Functions (Signaux temps réel & Paiements)
- `supabase/functions/realtime-signals/index.ts` : délivre les prédictions IA **en ligne uniquement** (`Cache-Control: no-store`), gratuites pour l’admin et réservées aux abonnés actifs pour les clients.
- `supabase/functions/payment-webhook/index.ts` : vérifie les signatures **MonCash** côté serveur avant d’activer un abonnement en Gourdes (HTG) pour 30 jours ou 365 jours.

## 4. Vérification PWA avant mise en ligne
- **Desktop (Chrome / Edge)** : DevTools → *Application* → *Manifest* & *Service Workers* (aucune erreur).
- **Android (Chrome)** : vérifier le bouton *Installer l’app* et l’icône adaptative (`icon-maskable-512.png`).
- **iOS (Safari)** : vérifier *Partager → Sur l’écran d’accueil* (`apple-touch-icon.png`, mode `standalone`).
- **Hors ligne** : vérifier que l’App Shell s’ouvre mais que les prédictions IA affichent l’état *Connexion internet requise*.
