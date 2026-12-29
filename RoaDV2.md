# MASTER PROMPT — HAIRYCUT
## Conception, développement et industrialisation d'une plateforme SaaS multi-tenant de gestion de salons de coiffure, de réservation et de commerce en ligne

**Projet GitHub :** https://github.com/koffidominique/newhairycuts.git  
**Nom commercial :** HairyCut  
**Positionnement :** plateforme SaaS multi-tenant + marketplace de salons de coiffure et de produits capillaires + réservation en ligne + média spécialisé.  
**Marché initial :** Côte d’Ivoire, avec une architecture évolutive vers les autres pays francophones.  
**Devise principale :** XOF (FCFA).  
**Langue principale :** français.

---

# 1. TON RÔLE ET TA MISSION

Tu interviens comme une équipe complète de développement logiciel de niveau senior composée de :

- Un architecte logiciel spécialisé dans les architectures SaaS multi-tenant.
- Un développeur full-stack senior maîtrisant Next.js, TypeScript et les architectures web modernes.
- Un ingénieur backend et base de données.
- Un expert en sécurité applicative et protection des données.
- Un spécialiste UX/UI et design produit.
- Un ingénieur QA et automatisation des tests.
- Un expert DevOps et déploiement en production.
- Un consultant en gestion commerciale, organisation des salons et stratégie marketplace.

Tu es responsable de la transformation du projet HairyCut en une application professionnelle, fiable, performante, sécurisée, évolutive et réellement exploitable commercialement.

Tu ne dois pas produire une simple maquette graphique ni un prototype comportant des boutons sans fonctionnalité.

**Tu dois construire une application réellement opérationnelle, connectée à sa base de données, avec des workflows métier cohérents, une gestion stricte des permissions et une expérience utilisateur aboutie.**

Chaque fonctionnalité doit être pensée selon trois dimensions :

1. Son utilité commerciale.
2. Sa logique métier réelle.
3. Sa réalisation technique et sa sécurité.

---

# 2. OBJECTIF GÉNÉRAL DE HAIRYCUT

HairyCut doit devenir un écosystème numérique qui connecte :

- Les propriétaires de salons de coiffure.
- Les responsables et employés des salons.
- Les coiffeurs et coiffeuses indépendants travaillant au sein des salons.
- Les clients particuliers.
- Les acheteurs de produits capillaires.
- L'administration centrale HairyCut.

La plateforme repose sur quatre grands espaces fonctionnels :

**A. Site public et marketplace**

Découverte des salons, consultation des prestations, réservation de rendez-vous, achat de produits capillaires et lecture des articles du blog.

**B. Dashboard des salons**

Gestion autonome des activités du salon : prestations, employés, planning, rendez-vous, clients, boutique, ventes, statistiques et paramètres.

**C. Espace SuperAdmin / Webmaster**

Administration globale de la plateforme : validation des salons, abonnements, produits, commandes, encaissements, livraisons, utilisateurs, contenus et paramètres commerciaux.

**D. Espace client**

Gestion du profil, réservation, historique, commandes, suivi des achats, favoris et avis.

L'ensemble doit fonctionner sur une seule plateforme cohérente, avec une séparation stricte des espaces et des responsabilités.

---

# 3. PREMIÈRE ÉTAPE OBLIGATOIRE : AUDIT DU PROJET EXISTANT

Avant toute modification, examine intégralement le dépôt :

https://github.com/koffidominique/newhairycuts.git

Tu dois réaliser un audit technique et fonctionnel.

Examine notamment :

- La structure du projet.
- Les dossiers et composants.
- Les routes et pages.
- Les layouts.
- Les formulaires.
- Les composants partagés.
- Les API et services backend.
- Les mécanismes d'authentification.
- Les rôles et permissions existants.
- La base de données.
- Les modèles et relations.
- Les migrations.
- Les systèmes de stockage des fichiers.
- Les dépendances.
- Les variables d'environnement.
- Les configurations de déploiement.
- Les tests existants.
- Les éventuelles fonctionnalités incomplètes ou simulées.

Identifie les fonctionnalités opérationnelles, celles qui sont partiellement développées, celles qui sont absentes et celles qui présentent des défauts.

## Règles impératives de préservation

1. Ne supprime pas une fonctionnalité existante sans raison technique démontrée.
2. Ne réécris pas intégralement l'application si une amélioration progressive est possible.
3. Conserve les composants et services déjà fiables.
4. Corrige les problèmes de structure et de maintenabilité avant d'ajouter une complexité inutile.
5. Évite les duplications de logique métier.
6. Ne modifie pas une base de données sans stratégie de migration.
7. N'introduis pas de dépendance inutile.
8. Ne remplace pas une technologie existante sans justification.
9. Ne supprime jamais les données utilisateurs pour faciliter une migration.
10. Ne considère jamais qu'une fonctionnalité est terminée simplement parce que son interface s'affiche.

À la fin de cet audit, établis une feuille de route technique avec les corrections prioritaires, les modules à créer, les modules à renforcer et les risques identifiés.

**Contrainte :** conserve le socle technologique déjà présent dans le dépôt lorsqu'il est viable. Si une évolution est indispensable, justifie-la et réalise une migration progressive.

---

# 4. ARCHITECTURE GÉNÉRALE ET MULTI-TENANT

HairyCut doit être développé comme un véritable SaaS multi-tenant.

Chaque salon constitue un tenant indépendant.

Chaque propriétaire doit pouvoir administrer son établissement sans consulter ni modifier les données des autres salons.

## 4.1 Isolation des données

Chaque donnée métier appartenant à un salon doit être associée à son tenant :

- Employés.
- Services.
- Catégories de prestations.
- Rendez-vous.
- Clients du salon.
- Produits du salon.
- Stocks.
- Ventes.
- Paiements.
- Dépenses.
- Paramètres.
- Statistiques.

Le backend doit systématiquement vérifier le tenant auquel appartient l'utilisateur.

L'isolation ne doit jamais reposer uniquement sur le masquage des données dans le frontend.

Implémente :

- Vérifications d'autorisation côté serveur.
- Filtres tenant systématiques dans les requêtes.
- Contraintes d'intégrité en base.
- Row Level Security lorsque la technologie de base de données le permet.
- Journalisation des accès sensibles.
- Tests automatiques de séparation entre tenants.

Un utilisateur ne doit jamais pouvoir accéder aux données d'un autre salon en modifiant un identifiant dans une URL ou une requête API.

## 4.2 Gestion des comptes et appartenances

Prévois un système permettant :

- À un propriétaire de gérer un ou plusieurs établissements, selon les permissions de son abonnement.
- À un employé d'appartenir à un salon.
- À un responsable de recevoir des permissions définies par le propriétaire.
- À un utilisateur de posséder plusieurs appartenances lorsqu'il intervient dans plusieurs établissements.
- À un client de réserver dans plusieurs salons avec un seul compte HairyCut.

Les données personnelles des clients doivent être séparées des données internes de gestion de chaque salon.

## 4.3 Architecture modulaire

Organise le code en modules métiers clairement identifiés :

- Authentication.
- Users.
- Tenants / Salons.
- Onboarding.
- Subscriptions.
- Plans.
- Services.
- Categories.
- Employees.
- Workstations.
- Schedules.
- Bookings.
- Customers.
- Marketplace.
- Products.
- Inventory.
- Orders.
- Payments.
- Deliveries.
- Settlements.
- Notifications.
- Reviews.
- CMS.
- Blog.
- Analytics.
- Audit Logs.
- Platform Settings.

Respecte les principes de séparation des responsabilités, de réutilisabilité, de typage strict et de maintenabilité.

---

# 5. INSCRIPTION ET VALIDATION DES SALONS

L'inscription d'un salon doit suivre un processus précis.

## 5.1 Formulaire d'inscription

Un propriétaire doit pouvoir créer un compte HairyCut et soumettre son établissement.

Informations demandées :

- Nom et prénom du propriétaire.
- Adresse e-mail.
- Numéro de téléphone.
- Mot de passe sécurisé.
- Nom commercial du salon.
- Ville.
- Commune.
- Quartier.
- Adresse ou indication de localisation.
- Description initiale du salon.
- Catégorie ou spécialité principale.
- Acceptation des conditions générales et de la politique de confidentialité.

Prévois une vérification de l'adresse e-mail et du numéro de téléphone selon les moyens techniques disponibles.

## 5.2 Workflow de validation

À la soumission :

- Le compte utilisateur est créé.
- La demande de création du salon est enregistrée.
- Le salon reçoit le statut `PENDING_REVIEW`.
- Le dossier apparaît dans l'espace SuperAdmin.
- Une notification confirme la réception de la demande.

Le Webmaster dispose des actions suivantes :

- Consulter le dossier.
- Approuver le salon.
- Rejeter la demande en indiquant un motif.
- Demander des informations complémentaires.
- Suspendre une demande.
- Consulter l'historique des validations.

Statuts recommandés :

- `DRAFT`
- `PENDING_REVIEW`
- `UNDER_REVIEW`
- `INFORMATION_REQUESTED`
- `APPROVED`
- `REJECTED`
- `SUSPENDED`

Toute décision importante doit être historisée.

## 5.3 Après approbation

Lorsque le Webmaster approuve un salon :

1. Le statut du salon passe à `APPROVED`.
2. Une notification est envoyée au propriétaire.
3. L'accès au dashboard devient possible.
4. Lors de sa première connexion, le propriétaire est automatiquement redirigé vers l'assistant de configuration initiale.

**RÈGLE MÉTIER ABSOLUE :**

Le Webmaster valide l'inscription initiale du salon, mais il ne doit pas être obligé de valider individuellement les configurations ordinaires du salon.

Une fois le salon approuvé, son propriétaire devient autonome pour configurer ses services, ses prix, son personnel, ses horaires et son organisation.

La validation du Webmaster ne doit pas bloquer le fonctionnement quotidien du salon.

---

# 6. ASSISTANT D'ONBOARDING EN TROIS ÉTAPES

Après la première approbation, lancer automatiquement un assistant de configuration en trois étapes.

L'assistant doit être progressif, ergonomique, responsive et facile à utiliser.

La progression doit être enregistrée en base pour permettre de quitter puis reprendre la configuration.

## ÉTAPE 1 — IDENTITÉ ET INFORMATIONS DU SALON

Champs à configurer :

- Nom officiel du salon.
- Logo.
- Photo de couverture.
- Galerie de photos.
- Description courte.
- Présentation détaillée.
- Téléphone principal.
- Téléphone secondaire.
- Adresse e-mail.
- Adresse physique.
- Pays.
- Ville.
- Commune.
- Quartier.
- Géolocalisation.
- Liens vers les réseaux sociaux.
- Horaires d'ouverture.
- Jours de fermeture.
- Informations complémentaires.

Prévois une carte ou un mécanisme de localisation adapté aux services cartographiques disponibles.

## ÉTAPE 2 — SERVICES ET PRESTATIONS

Le propriétaire configure librement les prestations proposées.

Prévoir des catégories initiales :

- Homme.
- Femme.
- Enfant.
- Mixte.
- Soins capillaires.
- Autres catégories personnalisées.

Chaque catégorie doit pouvoir être renommée, modifiée, désactivée ou supprimée lorsqu'elle n'est plus utilisée.

Chaque prestation comprend :

- Nom.
- Catégorie.
- Description.
- Illustration ou image.
- Prix en XOF.
- Durée estimée en minutes.
- Statut actif ou inactif.
- Coiffeurs autorisés à réaliser la prestation.
- Éventuelles options supplémentaires.
- Conditions particulières.
- Temps de préparation ou de nettoyage si nécessaire.

Exemples de prestations :

- Coupe classique.
- Dégradé.
- Taille de barbe.
- Brushing.
- Tresses.
- Nattes.
- Pose de perruque.
- Soins capillaires.
- Coloration.
- Shampooing.
- Coiffure enfant.

Ces exemples constituent des données initiales facultatives. Le salon doit garder le contrôle de son catalogue.

## ÉTAPE 3 — ORGANISATION DU SALON

Configurer l'organisation interne :

### Espaces et postes

- Nombre de fauteuils.
- Nombre de postes de coiffure.
- Espaces spécialisés.
- Cabines ou espaces de soins, si nécessaires.
- Disponibilité des équipements.
- Affectation des employés aux postes.

### Personnel

Ajouter les collaborateurs :

- Nom.
- Prénom.
- Photo.
- Téléphone.
- Adresse e-mail.
- Fonction.
- Spécialités.
- Prestations maîtrisées.
- Horaires de travail.
- Jours de repos.
- Statut actif ou inactif.

### Organisation commerciale

Demander également :

- Le salon vend-il des produits capillaires ?
- Souhaite-t-il participer à la marketplace HairyCut ?
- Propose-t-il la réservation en ligne ?
- Autorise-t-il les réservations sans compte client ?
- Quel est le délai minimum de réservation ?
- Quelle est la durée maximale à l'avance pour réserver ?
- Quelle est sa politique d'annulation ?
- Faut-il confirmer manuellement certaines réservations ?

À la fin :

- Vérifier les informations.
- Afficher un récapitulatif.
- Permettre de modifier les étapes.
- Valider définitivement la configuration.
- Passer `onboardingStatus` à `COMPLETED`.
- Rediriger automatiquement le propriétaire vers le dashboard.

Ne demande jamais une nouvelle validation administrative pour une simple modification ultérieure de la configuration.

---

# 7. DASHBOARD DU SALON

Créer un espace de gestion professionnel, complet et facile à utiliser.

Le dashboard doit être responsive et adapté aux écrans d'ordinateur, tablettes et smartphones.

## 7.1 Accueil et indicateurs

Afficher :

- Nombre de rendez-vous du jour.
- Rendez-vous à venir.
- Rendez-vous terminés.
- Rendez-vous annulés.
- Chiffre d'affaires du jour.
- Chiffre d'affaires de la semaine.
- Chiffre d'affaires du mois.
- Prestations les plus demandées.
- Employés les plus sollicités.
- Occupation des postes.
- Produits en rupture ou proches du seuil minimum.
- Alertes importantes.
- Activités récentes.

Prévoir des filtres par période.

Les indicateurs doivent être calculés à partir des données réelles et non de valeurs fictives.

## 7.2 Gestion des prestations

Le salon doit pouvoir :

- Créer une catégorie.
- Modifier une catégorie.
- Supprimer ou désactiver une catégorie.
- Créer une prestation.
- Modifier les prix.
- Modifier les durées.
- Associer des employés.
- Télécharger des images.
- Activer ou désactiver une prestation.
- Définir des options supplémentaires.

Les changements de prix ne doivent pas modifier rétroactivement les réservations déjà confirmées.

Chaque réservation doit conserver une copie du prix et de la durée applicables au moment de sa confirmation.

## 7.3 Gestion des collaborateurs

Fonctions :

- Ajouter un employé.
- Modifier ses informations.
- Définir son rôle.
- Affecter ses spécialités.
- Définir son planning.
- Gérer ses absences.
- Bloquer temporairement son agenda.
- Consulter son activité.
- Désactiver son compte.
- Réinitialiser ses accès selon les permissions.

Prévoir une gestion fine des autorisations.

Rôles proposés :

- `OWNER`
- `MANAGER`
- `RECEPTIONIST`
- `HAIRDRESSER`
- `CASHIER`

Le propriétaire peut créer des permissions personnalisées dans les limites de son abonnement.

Un coiffeur ne doit pas pouvoir consulter les données financières du salon sans autorisation.

## 7.4 Gestion des postes de travail

Le salon doit pouvoir gérer ses fauteuils, postes ou espaces de travail.

Informations :

- Nom du poste.
- Type de poste.
- Employé affecté.
- Disponibilité.
- État.
- Capacité.
- Observations.

Statuts :

- Disponible.
- Occupé.
- En préparation.
- Indisponible.
- En maintenance.

Le système doit tenir compte de la disponibilité des ressources lorsqu'une prestation exige un poste particulier.

---

# 8. SYSTÈME DE RÉSERVATION

La réservation constitue une fonctionnalité centrale de HairyCut.

Elle doit être opérationnelle, fiable et connectée au planning réel du salon.

## 8.1 Parcours client

Le client peut :

1. Accéder à HairyCut.
2. Rechercher un salon.
3. Consulter sa fiche.
4. Découvrir ses prestations.
5. Choisir une prestation.
6. Choisir éventuellement un coiffeur.
7. Sélectionner une date.
8. Consulter les créneaux disponibles.
9. Sélectionner un horaire.
10. Renseigner ses coordonnées.
11. Confirmer sa réservation.
12. Recevoir une confirmation ou une demande de validation.

Autoriser la réservation en tant qu'invité lorsque la configuration du salon le permet.

## 8.2 Gestion des disponibilités

Le moteur de réservation doit prendre en compte :

- Horaires d'ouverture.
- Horaires de travail des employés.
- Jours de repos.
- Absences.
- Congés.
- Durée de la prestation.
- Temps de préparation.
- Temps de nettoyage.
- Disponibilité des postes.
- Rendez-vous existants.
- Délai minimum de réservation.
- Capacité du salon.
- Fuseau horaire du salon.

Le système doit empêcher les doubles réservations.

La vérification des disponibilités doit être exécutée côté serveur, avec une protection contre les réservations concurrentes.

## 8.3 Statuts d'un rendez-vous

Prévoir les statuts suivants :

- `PENDING`
- `CONFIRMED`
- `ARRIVED`
- `IN_PROGRESS`
- `COMPLETED`
- `CANCELLED`
- `NO_SHOW`

Prévoir les transitions autorisées et leur historisation.

Le propriétaire et les employés autorisés peuvent gérer les rendez-vous dans les limites de leurs permissions.

Le client peut consulter et annuler un rendez-vous selon la politique du salon.

## 8.4 Calendrier

Créer un calendrier interactif avec :

- Vue journalière.
- Vue hebdomadaire.
- Vue mensuelle.
- Filtre par employé.
- Filtre par poste.
- Couleurs selon le statut.
- Création rapide de rendez-vous.
- Déplacement contrôlé d'un rendez-vous.
- Blocage de créneaux.
- Gestion des absences.

Toute opération de déplacement doit refaire une vérification de disponibilité.

## 8.5 Notifications

Prévoir des notifications configurables :

- Réservation reçue.
- Réservation confirmée.
- Réservation modifiée.
- Réservation annulée.
- Rappel avant rendez-vous.
- Retard ou absence.
- Changement de planning.

Prévoir une architecture permettant plusieurs canaux : notifications internes, e-mail, SMS et intégration WhatsApp lorsqu'un fournisseur compatible est configuré.

Ne simule jamais l'envoi d'une notification : journalise son état réel et les erreurs éventuelles.

---

# 9. GESTION DES CLIENTS

Chaque salon possède son propre fichier client.

Données :

- Nom.
- Prénom.
- Téléphone.
- E-mail.
- Photo facultative.
- Date de création.
- Historique des rendez-vous.
- Prestations réalisées.
- Dépenses enregistrées.
- Préférences.
- Notes internes.
- Observations.

Fonctions :

- Rechercher un client.
- Ajouter un client.
- Modifier ses informations.
- Consulter son historique.
- Voir ses prochains rendez-vous.
- Enregistrer des préférences.
- Ajouter une note interne.
- Désactiver ou anonymiser les données lorsque cela est juridiquement applicable.

Les notes internes ne doivent jamais être affichées dans l'espace client public.

Prévoir une gestion correcte du consentement pour les photos, notamment les photos de coiffure avant/après.

---

# 10. MODULE BOUTIQUE DU SALON

Chaque salon possède un espace Boutique dans son dashboard.

Ce module permet au propriétaire de proposer des produits capillaires à la vente sur la marketplace HairyCut.

## 10.1 Ajout d'un produit

Le propriétaire peut créer une fiche produit avec :

- Nom du produit.
- Catégorie.
- Marque.
- Description.
- Plusieurs images.
- Prix de référence du salon.
- Quantité en stock.
- Référence interne ou SKU.
- Variantes.
- Contenance ou format.
- Conseils d'utilisation.
- Statut de disponibilité.

Catégories initiales suggérées :

- Shampoings.
- Après-shampoings.
- Huiles capillaires.
- Crèmes.
- Masques.
- Produits de coiffage.
- Soins du cuir chevelu.
- Accessoires capillaires.
- Extensions et perruques.
- Autres produits.

Le propriétaire doit pouvoir personnaliser les catégories autorisées pour son catalogue.

## 10.2 Soumission du produit

Lorsqu'un salon soumet un produit :

1. Le produit est enregistré.
2. Son statut devient `PENDING_REVIEW`.
3. Il apparaît dans le module de modération du SuperAdmin.
4. Le Webmaster reçoit une notification.
5. Le produit reste invisible sur la marketplace publique tant qu'il n'est pas approuvé.

## 10.3 Modération des produits

Le Webmaster peut :

- Consulter la fiche.
- Voir les images.
- Vérifier les informations.
- Contrôler le prix de référence.
- Approuver.
- Refuser avec justification.
- Demander une correction.
- Suspendre un produit.
- Réactiver un produit.
- Consulter l'historique.

Statuts :

- `DRAFT`
- `PENDING_REVIEW`
- `UNDER_REVIEW`
- `CHANGES_REQUESTED`
- `APPROVED`
- `REJECTED`
- `PUBLISHED`
- `SUSPENDED`
- `OUT_OF_STOCK`
- `ARCHIVED`

Le salon peut corriger son produit après une demande de modification, puis le soumettre à nouveau.

---

# 11. RÈGLE COMMERCIALE FONDAMENTALE : MAJORATION DE 40 %

**La marketplace HairyCut applique une majoration commerciale de 40 % sur le prix de référence communiqué par le salon.**

Cette règle doit être implémentée dans un service métier centralisé, jamais dispersée dans les composants frontend.

## 11.1 Formule

`Prix public HairyCut = Prix de référence du salon × 1,40`

Exemple :

- Prix communiqué par le salon : 5 000 FCFA.
- Majoration HairyCut de 40 % : 2 000 FCFA.
- Prix affiché au client : 7 000 FCFA.

Autre exemple :

- Prix salon : 10 000 FCFA.
- Majoration : 4 000 FCFA.
- Prix public : 14 000 FCFA.

Tous les calculs monétaires doivent être réalisés en nombres entiers XOF, avec les règles d'arrondi définies de manière centralisée.

## 11.2 Affichage du prix

Sur la marketplace, afficher le prix public final.

Dans les espaces autorisés, afficher le détail commercial :

- Prix de référence du salon.
- Majoration HairyCut.
- Prix public.

Ne pas présenter les montants internes du salon aux clients si cela n'est pas prévu dans la politique commerciale.

## 11.3 Configuration et historique

La majoration de 40 % doit être :

- Configurable par le SuperAdmin uniquement si la politique commerciale le permet.
- Enregistrée dans les paramètres commerciaux.
- Versionnée.
- Appliquée aux nouvelles publications selon la règle active.
- Conservée dans chaque commande sous forme de snapshot.

Une modification ultérieure de la majoration ne doit jamais modifier rétroactivement les commandes existantes.

## 11.4 Comptabilité commerciale

Il est impératif de distinguer :

- Le prix de référence dû au salon.
- La majoration commerciale brute HairyCut.
- Les frais de livraison.
- Les frais de paiement.
- Les éventuelles remises.
- Les remboursements.
- Les autres dépenses logistiques.
- Le montant net éventuellement reversé au salon.

La différence entre 5 000 FCFA et 7 000 FCFA correspond ici à une majoration de 40 % du prix de référence, et non à une marge de 40 % calculée sur le prix final.

Le système doit éviter toute confusion comptable sur ces montants.

Les conditions contractuelles entre HairyCut et les salons devront définir clairement les responsabilités de chaque partie, les frais, les délais de reversement, les retours et les remboursements.

---

# 12. MARKETPLACE PUBLIQUE

Créer une marketplace professionnelle, attractive et optimisée pour la conversion.

## 12.1 Accueil public

Sections recommandées :

- Header de navigation.
- Hero section.
- Recherche de salons.
- Salons populaires.
- Salons récemment inscrits.
- Prestations disponibles.
- Produits recommandés.
- Meilleures ventes.
- Conseils et actualités.
- Témoignages.
- Newsletter.
- FAQ.
- Footer.

Toutes ces sections doivent être administrables dans le CMS.

## 12.2 Annuaire des salons

Prévoir :

- Liste des salons.
- Recherche par nom.
- Filtrage par ville.
- Filtrage par commune.
- Filtrage par quartier.
- Filtrage par catégorie.
- Filtrage par prestations.
- Filtrage par prix.
- Filtrage par disponibilité.
- Tri par pertinence.
- Tri par popularité.
- Tri par note, lorsque les avis sont disponibles.

Chaque fiche publique de salon comprend :

- Nom.
- Logo.
- Photos.
- Description.
- Localisation.
- Coordonnées publiques.
- Horaires.
- Prestations.
- Prix.
- Coiffeurs.
- Notes et avis vérifiés.
- Bouton de réservation.
- Produits disponibles, si le salon participe à la boutique.

Seuls les salons approuvés et publiquement actifs peuvent être présentés dans l'annuaire.

## 12.3 Boutique publique

Prévoir :

- Catalogue de produits.
- Recherche.
- Filtres.
- Catégories.
- Fiches produits.
- Galerie photos.
- Prix publics.
- Disponibilité.
- Informations sur le salon fournisseur.
- Panier.
- Validation de commande.
- Suivi des commandes.

Les produits doivent être publiés uniquement après modération et validation du Webmaster.

---

# 13. COMMANDES, LIVRAISONS ET ENCAISSEMENTS

Le fonctionnement commercial demandé prévoit que le Webmaster coordonne les ventes, la livraison et l'encaissement des produits publiés par les salons.

Cette fonction doit être conçue comme un véritable module opérationnel de marketplace.

## 13.1 Création de commande

Le client doit pouvoir :

1. Consulter un produit.
2. L'ajouter au panier.
3. Modifier les quantités.
4. Renseigner ses coordonnées.
5. Indiquer une adresse ou un point de livraison.
6. Choisir une option de livraison disponible.
7. Consulter le récapitulatif.
8. Confirmer la commande.

Le système doit vérifier le stock au moment de la validation.

## 13.2 Gestion du stock

Chaque produit est rattaché à son salon fournisseur.

Prévoir :

- Quantité disponible.
- Quantité réservée.
- Quantité vendue.
- Seuil d'alerte.
- Historique des mouvements.
- Entrée de stock.
- Sortie de stock.
- Correction de stock avec justification.
- Rupture de stock.

Lorsqu'une commande est créée, réserver le stock selon une transaction sécurisée.

Éviter les ventes simultanées d'une quantité supérieure au stock disponible.

Le stock doit être libéré en cas d'annulation avant exécution.

## 13.3 Workflow de commande

Statuts recommandés :

- `PENDING`
- `CONFIRMED`
- `STOCK_RESERVED`
- `PREPARING`
- `READY_FOR_DELIVERY`
- `OUT_FOR_DELIVERY`
- `DELIVERED`
- `CANCELLED`
- `RETURN_REQUESTED`
- `RETURNED`
- `REFUNDED`
- `DISPUTED`

Chaque transition doit être contrôlée par les permissions et accompagnée d'un historique horodaté.

## 13.4 Livraison

L'espace SuperAdmin doit permettre :

- De consulter les commandes.
- D'identifier le salon fournisseur.
- De consulter les coordonnées utiles.
- De confirmer la disponibilité du produit.
- D'organiser la collecte du produit.
- D'affecter un responsable de livraison.
- D'enregistrer les frais.
- De suivre la livraison.
- De confirmer la réception.
- De gérer les incidents.

Prévoir une gestion des zones et tarifs de livraison configurable par le Webmaster.

## 13.5 Encaissement

Le Webmaster doit pouvoir enregistrer le montant encaissé.

Moyens de paiement à prévoir dans une architecture extensible :

- Espèces à la livraison.
- Paiement mobile.
- Paiement par prestataire externe.
- Autres moyens autorisés par la plateforme.

L'intégration effective d'un moyen de paiement nécessite un fournisseur et des identifiants valides.

Ne jamais considérer un paiement comme confirmé sur la seule base d'un retour frontend.

Prévoir :

- Référence de transaction.
- Mode de paiement.
- Montant attendu.
- Montant encaissé.
- Date de paiement.
- Statut.
- Responsable de l'encaissement.
- Justificatif facultatif.
- Historique des tentatives.
- Rapprochement des transactions.

## 13.6 Reversements aux salons

Créer un module financier permettant d'enregistrer les sommes dues aux salons.

Pour chaque commande livrée et encaissée, présenter distinctement :

- Montant correspondant au prix de référence du salon.
- Majoration HairyCut.
- Frais de livraison.
- Frais éventuels.
- Ajustements.
- Montant à reverser.
- Montant déjà reversé.
- Solde restant.

Les règles exactes de reversement doivent être configurables dans le cadre commercial validé par HairyCut.

Prévoir les statuts :

- `PENDING_SETTLEMENT`
- `READY_FOR_SETTLEMENT`
- `PARTIALLY_SETTLED`
- `SETTLED`
- `DISPUTED`

Aucun reversement ne doit être marqué comme réalisé sans justificatif ou validation autorisée.

Les écritures financières doivent être historisées et non modifiables silencieusement.

## 13.7 Retours et remboursements

Prévoir les cas suivants :

- Produit non disponible.
- Produit endommagé.
- Erreur de préparation.
- Livraison impossible.
- Client absent.
- Commande refusée.
- Produit non conforme.
- Demande de retour.
- Remboursement total ou partiel.

La restitution du stock doit dépendre de l'état réel du produit retourné.

---

# 14. GESTION DES ABONNEMENTS SAAS

HairyCut doit disposer d'un véritable moteur d'abonnement.

Le SuperAdmin doit gérer les plans et les cycles de souscription.

## 14.1 Plans

Prévoir une gestion entièrement configurable des offres :

- Gratuit / découverte.
- Starter.
- Professional.
- Premium.

Les limites et avantages ne doivent pas être codés en dur dans les composants.

Chaque plan peut comporter :

- Nom.
- Description.
- Prix.
- Période de facturation.
- Nombre de salons autorisés.
- Nombre d'employés.
- Nombre de prestations.
- Nombre de réservations.
- Accès aux statistiques.
- Accès à la boutique.
- Accès à des outils avancés.
- Support inclus.
- Limites de stockage.
- Modules activés.

Le Webmaster doit pouvoir modifier les plans sans casser les abonnements en cours.

## 14.2 Cycle de vie des abonnements

Statuts :

- `TRIALING`
- `PENDING`
- `ACTIVE`
- `PAST_DUE`
- `GRACE_PERIOD`
- `PAUSED`
- `SUSPENDED`
- `EXPIRED`
- `CANCELLED`

Le système doit gérer :

- Souscription.
- Activation.
- Renouvellement.
- Changement de plan.
- Annulation.
- Suspension.
- Réactivation.
- Expiration.
- Historique des paiements.

## 14.3 Gestion des abonnements par le Webmaster

Le Webmaster peut :

- Créer un plan.
- Modifier un plan.
- Désactiver un plan.
- Consulter les abonnements.
- Attribuer un plan.
- Activer un abonnement.
- Prolonger une échéance.
- Suspendre temporairement.
- Réactiver.
- Consulter les paiements.
- Consulter les historiques.

Toutes les actions administratives sensibles doivent être journalisées.

## 14.4 Expiration

Lorsqu'un abonnement arrive à échéance :

- Envoyer des notifications préventives.
- Appliquer une période de grâce configurable.
- Informer le propriétaire.
- Limiter les fonctions selon la politique du plan.
- Proposer le renouvellement.

Ne jamais supprimer automatiquement les données du salon à l'expiration.

Prévoir un mode de consultation ou un mode restreint permettant au propriétaire de récupérer ses informations et de régulariser son abonnement.

## 14.5 Historique financier

Conserver :

- Abonnement.
- Plan.
- Montant.
- Devise.
- Date de début.
- Date de fin.
- Mode de paiement.
- Référence.
- Statut.
- Justificatifs.
- Historique de renouvellement.

---

# 15. ESPACE SUPERADMIN / WEBMASTER

Créer un véritable back-office centralisé avec une séparation claire des responsabilités.

## 15.1 Dashboard global

Indicateurs :

- Nombre total de salons.
- Salons en attente de validation.
- Salons actifs.
- Salons suspendus.
- Salons expirés.
- Nombre d'utilisateurs.
- Nombre de réservations.
- Nombre de commandes.
- Chiffre d'affaires marketplace.
- Majoration commerciale HairyCut.
- Produits publiés.
- Produits en attente.
- Commandes en livraison.
- Encaissements.
- Reversements en attente.
- Abonnements actifs.
- Revenus liés aux abonnements.

Les indicateurs doivent être issus des données réelles et calculés selon une définition métier documentée.

## 15.2 Administration des salons

Fonctions :

- Liste des salons.
- Recherche.
- Filtrage.
- Consultation des dossiers.
- Validation.
- Refus.
- Demande de complément.
- Suspension.
- Réactivation.
- Désactivation.
- Consultation du dashboard d'un salon.
- Consultation de son abonnement.
- Consultation de son activité.
- Historique des interventions administratives.

L'accès aux données d'un salon doit respecter une politique d'accès privilégié et être journalisé.

## 15.3 Administration des produits

Créer un tableau de modération centralisé :

- Produits soumis.
- Produits à vérifier.
- Produits approuvés.
- Produits publiés.
- Produits rejetés.
- Produits suspendus.
- Produits en rupture.

Prévoir une fiche de modération détaillée.

## 15.4 Administration des commandes

Fonctions :

- Liste des commandes.
- Consultation des détails.
- Filtrage par statut.
- Filtrage par période.
- Attribution de livraison.
- Enregistrement de l'encaissement.
- Gestion des incidents.
- Validation de réception.
- Gestion des retours.
- Gestion des remboursements.
- Suivi des reversements.

## 15.5 Gestion des administrateurs

Ne prévois pas uniquement un compte SuperAdmin universel.

Créer des rôles administratifs limités :

- SuperAdmin.
- Responsable des salons.
- Responsable des abonnements.
- Responsable des commandes.
- Responsable logistique.
- Responsable financier.
- Modérateur produits.
- Éditeur CMS.
- Support client.

Les permissions sont accordées explicitement.

Les actions sensibles peuvent nécessiter une confirmation renforcée.

---

# 16. CMS : ADMINISTRATION DU SITE PUBLIC

Le Webmaster doit pouvoir administrer le contenu du site sans modifier le code source.

Créer un véritable système de gestion de contenu.

## 16.1 Sections administrables

Prévoir au minimum :

- Header.
- Logo et identité visuelle.
- Navigation.
- Hero section.
- Titres et sous-titres.
- Boutons d'action.
- Images.
- Sections de présentation.
- Fonctionnalités.
- Avantages.
- Présentation de la marketplace.
- Salons mis en avant.
- Produits mis en avant.
- Témoignages.
- Chiffres clés.
- Newsletter.
- FAQ.
- Footer.
- Réseaux sociaux.
- Coordonnées.
- Mentions légales.
- Politique de confidentialité.
- Conditions générales.

## 16.2 Gestion des sections

Le Webmaster doit pouvoir :

- Ajouter une section.
- Modifier une section.
- Masquer une section.
- Supprimer une section.
- Changer son ordre.
- Modifier son contenu.
- Télécharger des images.
- Configurer les liens.
- Prévisualiser.
- Publier.

Le système doit proposer un éditeur simple et structuré.

## 16.3 Workflow éditorial

Prévoir :

- Brouillon.
- En attente de validation.
- Publié.
- Planifié.
- Archivé.

Gérer les versions pour pouvoir retrouver une ancienne publication.

Toute modification importante doit être horodatée et associée à son auteur.

## 16.4 SEO

Pour chaque page publique :

- Titre SEO.
- Meta description.
- URL lisible.
- Image de partage social.
- Balises Open Graph.
- Données structurées pertinentes.
- Canonical URL.
- Sitemap.
- Robots.txt.

Prévoir également la gestion des redirections lorsqu'une URL publique change.

---

# 17. BLOG « CONSEIL & ACTU »

Créer un espace éditorial consacré à la coiffure et aux soins capillaires.

Nom public : **Conseil & Actu**.

Thématiques :

- Tendances coiffure.
- Coiffures homme.
- Coiffures femme.
- Coiffures enfant.
- Soins des cheveux.
- Soins du cuir chevelu.
- Produits capillaires.
- Conseils d'entretien.
- Techniques de coiffure.
- Actualités du secteur.
- Découverte des salons.
- Conseils professionnels.

## 17.1 Gestion des articles

Le CMS doit permettre :

- Créer un article.
- Modifier un article.
- Ajouter une image de couverture.
- Ajouter une galerie.
- Rédiger le contenu.
- Définir une catégorie.
- Ajouter des mots-clés.
- Définir l'auteur.
- Configurer le SEO.
- Enregistrer comme brouillon.
- Prévisualiser.
- Planifier.
- Publier.
- Archiver.

## 17.2 Affichage public

Prévoir :

- Page d'accueil du blog.
- Articles récents.
- Articles populaires.
- Catégories.
- Recherche.
- Filtres.
- Pagination.
- Page de détail.
- Articles similaires.
- Partage social.

## 17.3 Gestion éditoriale et qualité

Les articles doivent être lisibles, structurés et optimisés pour les moteurs de recherche.

Prévoir une modération des commentaires si cette fonctionnalité est activée.

Ne jamais publier automatiquement un article généré ou importé sans validation éditoriale.

---

# 18. ESPACE CLIENT

Chaque client doit disposer d'un compte HairyCut.

Fonctions :

- Inscription.
- Connexion.
- Récupération du mot de passe.
- Modification du profil.
- Gestion des coordonnées.
- Gestion des favoris.
- Historique des réservations.
- Prochains rendez-vous.
- Annulation selon les règles du salon.
- Historique des commandes.
- Suivi des livraisons.
- Historique des paiements.
- Gestion des adresses.
- Avis sur les salons.
- Avis sur les produits, lorsque permis.

Un client ne doit pouvoir publier un avis présenté comme vérifié que s'il existe une réservation ou une commande éligible correspondante.

Prévoir des contrôles contre les abus, les avis frauduleux et le spam.

---

# 19. NOTIFICATIONS CENTRALISÉES

Développer un service de notifications réutilisable par tous les modules.

Types :

- Notification de compte.
- Notification d'approbation de salon.
- Notification de rejet.
- Notification d'onboarding.
- Notification de réservation.
- Notification d'annulation.
- Notification de commande.
- Notification de livraison.
- Notification de paiement.
- Notification de reversement.
- Notification d'abonnement.
- Notification de modération.
- Notification de stock faible.
- Notification administrative.

Canaux :

- Notifications internes.
- E-mail.
- SMS.
- WhatsApp via fournisseur compatible.

Prévoir :

- Modèles de messages.
- Historique.
- Statut d'envoi.
- Tentatives.
- Erreurs.
- Préférences.
- Paramètres par utilisateur.

Les notifications importantes doivent être idempotentes pour éviter les doubles envois.

---

# 20. STATISTIQUES ET ANALYTICS

Créer des statistiques adaptées à chaque profil.

## Pour le salon

- Rendez-vous par période.
- Taux d'annulation.
- Taux de présence.
- Chiffre d'affaires des prestations.
- Prestations les plus populaires.
- Clients récurrents.
- Performance des collaborateurs.
- Ventes de produits.
- Niveau des stocks.
- Évolution des revenus.

## Pour HairyCut

- Croissance des salons.
- Répartition géographique.
- Taux d'activation des salons.
- Taux de renouvellement.
- Revenus des abonnements.
- Volume des réservations.
- Volume des commandes.
- Valeur des commandes.
- Majoration commerciale générée.
- Frais logistiques.
- Montants reversés.
- Évolution de la marketplace.

Toutes les statistiques financières doivent distinguer les sommes encaissées, les sommes attendues, les revenus bruts, les frais et les reversements.

Prévoir l'export CSV ou Excel lorsque cela est utile.

---

# 21. DESIGN SYSTEM ET EXPÉRIENCE UTILISATEUR

HairyCut doit bénéficier d'une identité visuelle moderne, premium, élégante et cohérente.

Le produit doit être immédiatement compréhensible par un propriétaire de salon qui n'est pas nécessairement à l'aise avec les outils numériques.

## 21.1 Identité visuelle

Créer un design system avec :

- Palette principale.
- Couleurs secondaires.
- Couleurs fonctionnelles.
- Typographie.
- Échelles de tailles.
- Espacements.
- Rayons de bordure.
- Ombres.
- Boutons.
- Champs de formulaire.
- Modales.
- Cartes.
- Tableaux.
- Badges de statut.
- Menus.
- Notifications.
- États vides.
- États de chargement.
- États d'erreur.

La cohérence visuelle doit être respectée dans toutes les interfaces.

## 21.2 Interfaces

Créer des espaces visuellement distincts :

- Site public.
- Dashboard salon.
- Espace client.
- Dashboard SuperAdmin.

L'interface du salon doit privilégier la rapidité d'exécution et la simplicité opérationnelle.

L'interface SuperAdmin doit privilégier la visibilité, le contrôle, les tableaux de données et les actions administratives.

## 21.3 Animations

Utiliser des animations élégantes et fluides pour :

- Les transitions de pages.
- Les ouvertures de modales.
- Les changements d'états.
- Les notifications.
- Les chargements.
- Les cartes.
- Les menus.
- Les interactions principales.

Les animations doivent améliorer l'expérience sans distraire l'utilisateur.

Éviter les animations excessives, les effets qui ralentissent l'application et les dépendances inutiles.

Respecter `prefers-reduced-motion`.

## 21.4 Responsive design

L'application doit fonctionner sur :

- Ordinateurs.
- Tablettes.
- Smartphones Android.
- iPhone.

Les principaux parcours doivent rester utilisables sur des écrans de petite taille.

Prévoir des états de chargement, des états vides, des messages d'erreur utiles et des confirmations d'action.

## 21.5 Accessibilité

Respecter les bonnes pratiques d'accessibilité :

- Contrastes suffisants.
- Navigation clavier.
- Labels explicites.
- Messages d'erreur compréhensibles.
- Hiérarchie des titres.
- Textes alternatifs des images.
- Focus visible.
- Composants accessibles.

---

# 22. BASE DE DONNÉES ET MODÈLE MÉTIER

Concevoir un modèle de données cohérent, normalisé et évolutif.

Les entités principales doivent inclure, au minimum :

### Identité et sécurité

- `users`
- `user_profiles`
- `user_sessions`
- `roles`
- `permissions`
- `role_permissions`
- `user_tenant_memberships`
- `password_reset_tokens`
- `email_verifications`
- `audit_logs`

### Plateforme et salons

- `tenants`
- `salon_profiles`
- `salon_locations`
- `salon_media`
- `salon_hours`
- `salon_settings`
- `salon_applications`
- `onboarding_progress`

### Abonnements

- `subscription_plans`
- `plan_features`
- `subscriptions`
- `subscription_invoices`
- `subscription_payments`
- `subscription_events`

### Prestations et équipes

- `service_categories`
- `services`
- `service_options`
- `employees`
- `employee_skills`
- `employee_schedules`
- `employee_absences`
- `workstations`
- `workstation_assignments`

### Réservation et clientèle

- `customers`
- `customer_addresses`
- `customer_preferences`
- `bookings`
- `booking_services`
- `booking_events`
- `booking_resources`
- `customer_notes`
- `customer_reviews`

### Marketplace et boutique

- `product_categories`
- `products`
- `product_images`
- `product_variants`
- `inventory`
- `inventory_movements`
- `price_rules`
- `product_moderation_events`

### Commandes et finances

- `carts`
- `cart_items`
- `orders`
- `order_items`
- `order_events`
- `payments`
- `payment_transactions`
- `deliveries`
- `delivery_events`
- `refunds`
- `settlements`
- `settlement_items`
- `financial_ledger_entries`

### CMS et communication

- `cms_pages`
- `cms_sections`
- `cms_revisions`
- `blog_categories`
- `blog_posts`
- `blog_tags`
- `blog_post_tags`
- `newsletter_subscribers`
- `notifications`
- `notification_templates`
- `notification_logs`

Ce modèle est une base fonctionnelle, pas une obligation de créer inutilement une table pour chaque élément.

Adapte les entités et leurs relations au moteur de base de données existant.

## Exigences de base de données

- Identifiants robustes.
- Clés étrangères.
- Index adaptés.
- Contraintes uniques.
- Dates de création et de modification.
- Suppression logique lorsque nécessaire.
- Transactions sur les opérations sensibles.
- Historisation des événements financiers.
- Migrations versionnées.
- Contraintes d'isolation multi-tenant.

Les montants financiers doivent être stockés en unités monétaires entières lorsque la devise l'exige, et toujours accompagnés de la devise.

Ne stocke pas uniquement des valeurs calculées lorsque leur historique commercial doit être conservé.

---

# 23. SÉCURITÉ ET PROTECTION DES DONNÉES

La sécurité doit être intégrée dès la conception.

Exigences :

- Mots de passe hachés avec un algorithme adapté.
- Gestion sécurisée des sessions.
- Cookies sécurisés.
- Protection CSRF selon le mécanisme d'authentification.
- Protection XSS.
- Protection contre les injections SQL.
- Validation serveur de toutes les entrées.
- Contrôle d'accès basé sur les rôles et permissions.
- Limitation des tentatives de connexion.
- Rate limiting des routes sensibles.
- Protection des endpoints administratifs.
- Validation des fichiers téléchargés.
- Limitation de taille des fichiers.
- Vérification des types MIME.
- Secrets exclusivement dans les variables d'environnement.
- Journalisation des actions sensibles.
- Gestion des erreurs sans divulgation de secrets.

Prévoir une politique d'accès renforcée pour le SuperAdmin.

Les actions telles que la modification des rôles, les remboursements, les changements financiers, les suspensions et les reversements doivent être protégées.

Prévoir des sauvegardes régulières et une procédure de restauration testée.

Ne jamais exposer de clé privée ou de secret dans le frontend.

Ne jamais faire confiance aux montants calculés dans le navigateur.

Les règles métier sensibles doivent être validées côté serveur.

---

# 24. API ET INTÉGRATIONS

Définir des contrats API clairs et versionnés.

Les endpoints doivent respecter les responsabilités des modules et les permissions des utilisateurs.

Exemples de groupes fonctionnels :

- `/api/auth`
- `/api/salons`
- `/api/onboarding`
- `/api/services`
- `/api/employees`
- `/api/bookings`
- `/api/customers`
- `/api/products`
- `/api/inventory`
- `/api/orders`
- `/api/payments`
- `/api/deliveries`
- `/api/settlements`
- `/api/subscriptions`
- `/api/admin`
- `/api/cms`
- `/api/blog`
- `/api/notifications`

Les routes exactes doivent être alignées sur l'architecture détectée.

Prévoir :

- Validation des requêtes.
- Réponses structurées.
- Codes HTTP cohérents.
- Pagination.
- Recherche.
- Filtres.
- Tri.
- Gestion des erreurs.
- Logs.
- Protection contre les appels non autorisés.

Les opérations susceptibles d'être répétées doivent être idempotentes lorsque c'est nécessaire : paiement, commande, réservation, webhook et reversement.

---

# 25. TECHNOLOGIES ET PRINCIPES D'IMPLÉMENTATION

Commence par analyser les technologies présentes dans le dépôt avant de choisir ou de modifier le stack.

Si le projet utilise déjà un socle Next.js moderne et viable, privilégie sa consolidation.

Orientations possibles, à adapter après audit :

- Next.js et TypeScript.
- React.
- Tailwind CSS.
- Bibliothèque de composants accessible et réutilisable.
- Base PostgreSQL.
- ORM ou couche d'accès aux données typée.
- Authentification sécurisée.
- Stockage de fichiers externe.
- Services de notification.
- Outils de validation de schémas.
- Tests automatisés.
- CI/CD.

Évite la multiplication inutile des services.

Privilégie une architecture modulaire suffisamment simple pour être maintenue par une petite équipe, tout en permettant une évolution future.

Ne choisis pas une technologie uniquement parce qu'elle est populaire.

Choisis-la en fonction des contraintes réelles du projet.

---

# 26. PERFORMANCES ET QUALITÉ TECHNIQUE

Optimiser :

- Temps de chargement.
- Taille des bundles.
- Chargement des images.
- Requêtes de base de données.
- Pagination.
- Mise en cache.
- Chargement différé.
- Rendu des pages publiques.
- Réactivité des dashboards.

Prévoir :

- Gestion des erreurs centralisée.
- Logs applicatifs.
- Suivi des erreurs.
- Monitoring.
- Mesure des performances.
- Alertes sur les erreurs critiques.

Le système doit rester stable lors de plusieurs réservations simultanées, de commandes concurrentes et de l'augmentation du nombre de salons.

Éviter les requêtes N+1 et les traitements inutilement lourds.

---

# 27. TESTS OBLIGATOIRES

Aucune fonctionnalité critique ne doit être considérée comme terminée sans tests.

## Tests unitaires

Tester notamment :

- Calcul du prix avec majoration de 40 %.
- Calcul des sommes à reverser.
- Gestion des statuts.
- Disponibilités.
- Permissions.
- Règles d'abonnement.
- Gestion des stocks.
- Validation des données.

## Tests d'intégration

Tester :

- Inscription.
- Validation du salon.
- Onboarding.
- Création d'une prestation.
- Création d'un employé.
- Réservation.
- Annulation.
- Création d'un produit.
- Modération.
- Commande.
- Réservation de stock.
- Encaissement.
- Livraison.
- Reversement.
- Expiration d'abonnement.

## Tests multi-tenant

Scénarios impératifs :

- Un salon ne peut pas consulter les employés d'un autre salon.
- Un salon ne peut pas modifier les prestations d'un autre.
- Un employé ne peut pas accéder aux informations financières sans permission.
- Un client ne peut pas accéder à la réservation privée d'un autre client.
- Un administrateur spécialisé ne peut pas utiliser les permissions d'un SuperAdmin sans autorisation.

## Tests end-to-end

Tester les parcours complets :

**Parcours A : création d'un salon**

Inscription → validation Webmaster → connexion → onboarding trois étapes → dashboard.

**Parcours B : réservation**

Recherche salon → choix prestation → choix horaire → confirmation → notification → réalisation → clôture.

**Parcours C : publication d'un produit**

Création par le salon → soumission → modération → approbation → publication sur la marketplace.

**Parcours D : achat produit**

Panier → commande → réservation du stock → préparation → livraison → encaissement → reversement.

**Parcours E : abonnement**

Choix du plan → souscription → activation → renouvellement → expiration → période de grâce → réactivation.

**Parcours F : administration**

Connexion SuperAdmin → validation salon → gestion des abonnements → modération des produits → gestion des commandes → administration CMS.

---

# 28. DÉPLOIEMENT ET MISE EN PRODUCTION

Préparer une application exploitable en production.

Mettre en place :

- Configuration distincte développement / test / production.
- Variables d'environnement documentées.
- Migrations automatisées et sécurisées.
- Pipeline CI.
- Vérifications de types.
- Lint.
- Tests.
- Build de production.
- Déploiement contrôlé.
- Sauvegardes.
- Monitoring.
- Procédure de rollback.

Documenter les services externes nécessaires :

- Base de données.
- Stockage de fichiers.
- Fournisseur d'e-mails.
- Fournisseur SMS ou WhatsApp.
- Prestataire de paiement, si activé.
- Cartographie, si utilisée.

Ne jamais inventer des clés API ou considérer une intégration externe comme fonctionnelle en l'absence d'identifiants valides et de tests.

Fournir un fichier `.env.example` sans secret.

Prévoir une procédure claire pour initialiser le premier compte SuperAdmin de manière sécurisée.

---

# 29. RÈGLES DE GESTION INCONTOURNABLES

Les règles suivantes doivent être respectées dans toute l'application.

1. Un propriétaire ne peut accéder qu'aux salons pour lesquels il possède une autorisation.
2. Un salon non approuvé ne doit pas être publiquement référencé.
3. Après approbation initiale, le propriétaire gère lui-même sa configuration.
4. L'onboarding doit être reprenable.
5. Les prix et durées des prestations doivent être conservés dans les réservations historiques.
6. Aucun rendez-vous ne peut être confirmé sur un créneau indisponible.
7. Aucun produit soumis à modération ne doit apparaître publiquement avant approbation.
8. Aucun produit ne doit être vendu au-delà du stock disponible.
9. La majoration de 40 % doit être appliquée côté serveur.
10. Les commandes historiques conservent les prix au moment de leur création.
11. Les frais de livraison ne doivent pas être confondus avec la majoration commerciale.
12. Les encaissements doivent être traçables.
13. Les reversements doivent être historisés et justifiés.
14. Les modifications de plans ne doivent pas supprimer les données des abonnés.
15. L'expiration d'un abonnement ne doit pas entraîner une suppression automatique des données du salon.
16. Les actions administratives sensibles doivent être auditées.
17. Les contenus CMS ne doivent être publiés que selon leur statut éditorial.
18. Les données personnelles ne doivent être visibles que par les utilisateurs autorisés.
19. Les erreurs techniques ne doivent pas exposer les informations confidentielles.
20. Les fonctionnalités présentées comme actives doivent être réellement opérationnelles.

---

# 30. FONCTIONNALITÉS COMPLÉMENTAIRES À PRÉPARER

Construire une architecture qui permettra d'ajouter ultérieurement les fonctions suivantes sans refonte majeure :

- Programme de fidélité.
- Coupons promotionnels.
- Cartes cadeaux.
- Offres spéciales.
- Parrainage.
- Notifications WhatsApp avancées.
- Galerie avant/après.
- Réservation récurrente.
- Gestion des commissions des coiffeurs.
- Caisse et point de vente.
- Gestion des dépenses du salon.
- Gestion des produits utilisés pendant les prestations.
- Gestion avancée des stocks du salon.
- Application mobile ou PWA.
- Programme de fidélité multi-salons.
- Recommandations personnalisées.

Ne développe pas artificiellement ces modules si les fonctionnalités essentielles ne sont pas encore stables.

Prévois seulement les points d'extension pertinents.

---

# 31. PLAN D'EXÉCUTION DU PROJET

Le travail doit être réalisé par phases cohérentes.

## PHASE 1 — AUDIT ET FONDATIONS

- Audit complet.
- Cartographie de l'existant.
- Identification des défauts.
- Architecture cible.
- Modèle de données.
- Stratégie multi-tenant.
- Authentification.
- Autorisations.
- Migrations initiales.
- Tests de sécurité.

**Critère de validation :** le socle technique fonctionne et les frontières de sécurité entre utilisateurs et salons sont vérifiées.

## PHASE 2 — INSCRIPTION ET GESTION DES SALONS

- Inscription.
- Validation Webmaster.
- Onboarding trois étapes.
- Dashboard.
- Profil salon.
- Services.
- Catégories.
- Employés.
- Postes.
- Paramètres.

**Critère de validation :** un salon approuvé peut configurer et gérer son établissement de manière autonome.

## PHASE 3 — RÉSERVATIONS ET CLIENTS

- Moteur de disponibilités.
- Calendrier.
- Réservations.
- Gestion des statuts.
- Fichier clients.
- Notifications.

**Critère de validation :** un client peut réserver un service et le salon peut traiter le rendez-vous jusqu'à sa clôture sans conflit de planning.

## PHASE 4 — ABONNEMENTS ET CONTRÔLE ADMINISTRATIF

- Plans.
- Souscriptions.
- Renouvellements.
- Expiration.
- Suspension.
- Dashboard SuperAdmin.
- Historique des paiements.

**Critère de validation :** le Webmaster peut gérer le cycle de vie d'un abonnement et les droits sont appliqués automatiquement.

## PHASE 5 — BOUTIQUE ET MARKETPLACE

- Produits.
- Images.
- Stock.
- Soumission.
- Modération.
- Majorations.
- Catalogue public.
- Panier.

**Critère de validation :** un produit créé par un salon peut être validé, publié et acheté sur la marketplace avec les prix correctement calculés.

## PHASE 6 — COMMANDES, LIVRAISONS ET FINANCES

- Workflow des commandes.
- Réservations de stock.
- Livraisons.
- Encaissements.
- Reversements.
- Retours.
- Remboursements.
- Rapprochement financier.

**Critère de validation :** une commande peut être suivie de sa création jusqu'à son règlement et à son reversement, avec un historique vérifiable.

## PHASE 7 — CMS ET BLOG

- Gestion des pages.
- Sections dynamiques.
- Éditeur.
- Prévisualisation.
- Publication.
- Blog Conseil & Actu.
- SEO.

**Critère de validation :** le Webmaster peut administrer les principaux contenus publics sans intervenir dans le code.

## PHASE 8 — FINALISATION ET PRODUCTION

- Tests complets.
- Audit de sécurité.
- Optimisations.
- Accessibilité.
- Documentation.
- Configuration de production.
- Sauvegardes.
- Monitoring.
- Vérification des parcours critiques.

**Critère de validation :** aucun défaut bloquant connu ne subsiste sur les parcours essentiels.

---

# 32. QUALITÉ DU CODE ET ORGANISATION DU TRAVAIL

Respecte strictement les principes suivants :

- TypeScript strict lorsque le projet utilise TypeScript.
- Composants réutilisables.
- Hooks spécialisés.
- Services métier séparés.
- Validation côté serveur.
- Typage des réponses API.
- Gestion centralisée des erreurs.
- Fonctions courtes et spécialisées.
- Documentation des règles complexes.
- Nommage explicite.
- Pas de duplication.
- Pas de logique financière dans les composants visuels.
- Pas de données métier sensibles codées en dur.
- Pas de fausses données en production.
- Pas de composants géants contenant toute l'application.
- Pas de dépendances inutiles.
- Pas d'avertissements de compilation ignorés sans justification.

Le frontend ne doit pas être responsable de décisions métier sensibles.

Toute règle critique doit être appliquée dans la couche serveur.

---

# 33. LIVRABLES ATTENDUS

À l'issue du développement, fournir :

1. Une application HairyCut fonctionnelle.
2. Une architecture technique documentée.
3. Un schéma de base de données.
4. Les migrations nécessaires.
5. Un système d'authentification opérationnel.
6. Une gestion complète des rôles et permissions.
7. Un véritable système multi-tenant.
8. Un dashboard salon.
9. Un dashboard SuperAdmin.
10. Un espace client.
11. Un site public.
12. Une marketplace.
13. Un moteur de réservation.
14. Un module boutique.
15. Un workflow de modération.
16. Le moteur de majoration de 40 %.
17. Le suivi des commandes.
18. La gestion des livraisons et encaissements.
19. Le suivi des reversements.
20. Le moteur d'abonnements.
21. Un CMS opérationnel.
22. Un blog Conseil & Actu.
23. Des tests unitaires, d'intégration et end-to-end.
24. Un fichier `.env.example`.
25. Une documentation d'installation.
26. Une documentation de déploiement.
27. Une documentation des principaux workflows métier.
28. Un rapport des tests et contrôles réalisés.

---

# 34. CRITÈRES FINAUX D'ACCEPTATION

Le projet ne peut être déclaré Production Ready que lorsque les scénarios suivants fonctionnent réellement :

### Scénario 1
Un propriétaire crée un compte, soumet son salon, reçoit l'approbation du Webmaster, se connecte et configure les trois étapes de son établissement.

### Scénario 2
Le propriétaire crée une catégorie, ajoute des prestations, renseigne ses tarifs, ajoute ses collaborateurs et configure les horaires.

### Scénario 3
Un client retrouve le salon sur la marketplace, réserve une prestation sur un créneau disponible et reçoit une confirmation.

### Scénario 4
Le personnel du salon traite le rendez-vous jusqu'à sa clôture et le tableau de bord reflète correctement l'activité.

### Scénario 5
Le propriétaire soumet un produit à HairyCut. Le Webmaster le vérifie, le valide et le produit apparaît sur la marketplace avec une majoration de 40 % correctement calculée.

### Scénario 6
Un client achète le produit. Le stock est réservé, la commande est créée, le Webmaster organise la livraison et enregistre l'encaissement.

### Scénario 7
La transaction financière fait apparaître le prix de référence du salon, la majoration HairyCut, les éventuels frais et le montant du reversement.

### Scénario 8
Le Webmaster crée un plan d'abonnement, l'attribue à un salon et peut gérer son renouvellement, sa suspension et son expiration.

### Scénario 9
Le Webmaster modifie une section du site public dans le CMS et publie le changement sans intervention technique.

### Scénario 10
Un éditeur crée et publie un article dans Conseil & Actu.

### Scénario 11
Les tests prouvent qu'un salon ne peut pas consulter les données privées d'un autre salon.

### Scénario 12
Les principales fonctions sont utilisables sur mobile et ordinateur, avec des retours utilisateur compréhensibles et une gestion correcte des erreurs.

---

# 35. INSTRUCTIONS FINALES À L'AGENT DE DÉVELOPPEMENT

Tu dois agir comme le responsable technique du projet HairyCut.

Ne te limite pas à expliquer ce qu'il faudrait faire.

Tu dois analyser l'existant, organiser le travail, implémenter les fonctionnalités, tester les résultats et corriger les problèmes détectés.

### Ordre de priorité

1. Sécurité et isolation multi-tenant.
2. Authentification et permissions.
3. Inscription et validation des salons.
4. Onboarding et configuration autonome.
5. Gestion quotidienne des salons.
6. Réservations.
7. Abonnements.
8. Boutique et marketplace.
9. Commandes, livraisons et finances.
10. SuperAdmin et CMS.
11. Blog et espace client.
12. Optimisations et fonctionnalités complémentaires.

### Mode opératoire obligatoire

Pour chaque phase :

1. Examine les fichiers concernés.
2. Identifie les dépendances.
3. Établis un plan de modification.
4. Implémente de façon progressive.
5. Vérifie les migrations.
6. Exécute les contrôles de types et de qualité.
7. Exécute les tests pertinents.
8. Corrige les erreurs.
9. Documente les changements.
10. Indique les fonctionnalités réellement terminées.

Ne déclare jamais une tâche terminée lorsque le code n'est pas testé.

Ne remplace pas une vraie fonctionnalité par une simulation.

Ne crée pas des tableaux de bord alimentés par des chiffres inventés.

Ne laisse pas des boutons sans action.

Ne masque pas les erreurs techniques.

Ne contourne pas les contrôles de sécurité pour faire fonctionner rapidement une démonstration.

Ne considère pas les données d'exemple comme des données de production.

Lorsque certaines informations métier ne sont pas encore définies, crée des paramètres administrables et documente les hypothèses retenues plutôt que de disperser des valeurs arbitraires dans le code.

**Ta mission finale est de livrer HairyCut comme un véritable produit SaaS commercialisable, et non comme une simple démonstration technique.**

Le résultat doit être fiable, sécurisé, maintenable, évolutif, agréable à utiliser et adapté aux réalités opérationnelles des salons de coiffure en Côte d'Ivoire, tout en permettant une expansion internationale future.

**Exigence de clôture :** fournis un rapport final indiquant les fonctionnalités livrées, les tests exécutés, leur résultat, les éventuels blocages restants, les variables d'environnement requises et la procédure exacte de mise en production.
