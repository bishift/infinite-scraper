# Macros

> Auto-generated from data/macros/*.json — do not edit; change the macro "description" instead.
> To implement an unimplemented macro, run: `scraper record <name>`

| Name | Description | Status | Parameters | Steps | Updated |
|------|-------------|--------|------------|-------|---------|
| `get-caisse-info-all-rangs` | Récupérer en une seule exécution les infos sécurité sociale de TOUS les rangs d'un contrat individuel : état (VA valide, RA radié : seul indicateur fiable d'une radiation), qualité RO (assuré / ayant droit), date d'effet (1ère adhésion) et de radiation, date de fin d'effet de la période RO précédente, n° RO, clé, régime, caisse, centre, catégorie sociale. Résultat : tableau 'assures', une entrée par rang. | ✅ implemented | 1 | 8 | 2026-11-19 |
| `get-caisse-info-by-rang` | Macro: get-caisse-info-by-rang | ✅ implemented | 2 | 12 | 2026-03-10 |
| `get-cat-sociale-by-rang` | Récupérer la catégorie sociale de l'assuré de rang N d'un contrat individuel | ✅ implemented | 2 | 8 | 2026-10-01 |
| `get-date-debut-contrat` | Récupérer la date de début d'un contrat individuel ou adhésion à un contrat collectif | ✅ implemented | 1 | 9 | 2026-03-05 |
| `get-date-debut-contrat-ou-adhesion` | Récupérer la date de début d'effet à partir d'un n° d'affiliation (contrat individuel ou adhésion individuelle) | ✅ implemented | 1 | 8 | 2026-03-05 |
| `get-garanties-all-rangs` | Récupérer en une exécution les garanties de TOUS les rangs d'un contrat individuel (écran Produits/Garanties) : pour chaque assuré, toutes les lignes de la couverture (produit, garantie, dates d'adhésion et de radiation du produit et de la garantie), toutes pages comprises. Résultat : tableau 'assures', une entrée par rang avec sa liste 'garanties'. | ✅ implemented | 1 | 6 | 2026-11-18 |
| `get-history` | Macro: get-history | ✅ implemented | 1 | 7 | 2026-09-09 |

## Usage

```bash
# Record a new macro
scraper record <name>

# Run a macro
scraper run <name> --param key=value --param key2=value2

# Batch run from CSV
scraper run <name> --batch input.csv
```
