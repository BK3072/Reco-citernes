# Reco citernes

Contrôle des citernes DFCI avant saison : saisie sur place, hors réseau, puis rapport PowerPoint créé sur le téléphone.

**Aucune donnée de citerne n'est dans ce dépôt.** Le tableau Excel, le rapport de référence, les contrôles et les photos restent sur le téléphone.

## Installer
1. Dans ce dépôt : Settings > Pages, branche `main`, puis Save.
2. Sur le téléphone, ouvrir l'adresse dans Chrome, puis menu > Installer l'application.
3. Avec du réseau : importer l'Excel, puis le rapport de référence, et attendre « Cartes prêtes pour le hors réseau ».

## Fichiers
| Fichier | Rôle |
|---|---|
| `app.js`, `index.html`, `style.css` | Écrans |
| `base.js` | Stockage, Excel, sauvegarde, cartes hors réseau |
| `generateur.js` | Carroyage DFCI, carte des fiches, rapport .pptx |
| `sw.js` | Ouverture hors réseau et mises à jour : **changer `VERSION` à chaque modification** |
| `lib/` | Leaflet et JSZip (licences incluses) |

Cartes et pistes : © IGN, Géoplateforme (Plan IGN, BD TOPO).
