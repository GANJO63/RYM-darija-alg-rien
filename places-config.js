/* Configuration Google Places UI Kit (PlaceSearchElement).
   key vide = fonctionnement 100 % gratuit : seuls les liens « Ouvrir dans Google Maps » sont affichés.
   Pour activer l'affichage dans RYM : colle ici une clé navigateur Google Maps (restreinte à
   rym-darija-alg-rien.vercel.app/*, API Maps JavaScript + Places UI Kit uniquement) ET fixe un quota
   journalier dans Google Cloud (voir RAPPORT_FINAL.md). Ne jamais activer la facturation sans plafond. */
window.RYM_GMAPS = {
  key: '',
  maxPerDay: 12,   // chargements Google max par appareil et par jour
  maxResults: 8    // résultats max par recherche
};
