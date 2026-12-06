# minishop

Panier d'achat minimal en TypeScript, sans dépendance, qui sert de fixture au banc A/B du Kit.

## Language

**Panier**:
La structure en mémoire (`Cart`) qui porte les **Articles** et le **Coupon** éventuel.
_Avoid_: basket

**Article**:
Une ligne du panier : `sku`, `name`, `unitPriceCents` et `qty`. Un **SKU** identique fusionne les
quantités au lieu de créer une seconde ligne.

**SKU**:
L'identifiant stable d'un produit dans le catalogue (`tea`, `coffee`, `chocolate`).

**Coupon**:
Une remise en pourcentage entier (0–100) appliquée au sous-total pour produire le total.
_Avoid_: voucher

**Centime**:
L'unité monétaire interne : tous les montants sont des entiers de centimes ; l'euro n'apparaît
qu'à l'affichage.
