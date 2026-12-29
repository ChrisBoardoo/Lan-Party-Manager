// Mirrors BINGO_PRESETS in backend/bingo_utils.py so already-generated LAN Bingo
// grids stored in DB translate live whenever a member switches UI language FR <-> EN.
// Custom admin-edited labels not in the preset list are returned unchanged.

const BINGO_PRESET_PAIRS: ReadonlyArray<readonly [fr: string, en: string]> = [
  ["Quelqu'un a oublié son câble RJ45", 'Someone forgot their Ethernet cable'],
  ['Windows Update force un reboot en pleine partie', 'Windows Update forces a mid-match reboot'],
  ['Part de pizza froide mangée à 3h du matin', 'Cold pizza slice eaten at 3 AM'],
  ['Clutch 1v3+ héroïque sous les cris de la salle', 'Heroic 1v3+ clutch cheered by the room'],
  ['Prendre une bulle (0 manche gagnée) en tournoi', 'Lose a tournament match without winning a round'],
  ["Quelqu'un s'endort sur sa chaise ou son clavier", 'Someone falls asleep at their desk'],
  ['Une multiprise saute ou est débranchée par erreur', 'Someone accidentally unplugs a power strip'],
  ['Oubli de casque ou micro muet pendant 10 min', 'Forgot headset or talked muted for 10 mins'],
  ['Pic de ping à 200+ ms pendant un teamfight', '200+ ms ping spike during a teamfight'],
  ['Teamkill ou flash alliée légendaire', 'Legendary teamkill or team flash'],
  ["Tour d'au moins 4 boîtes à pizza / cartons empilés", 'Tower of at least 4 stacked pizza boxes'],
  ['Alt+F4 théâtral devant témoins', 'Theatrical Alt+F4 witnessed by the crew'],
  ['Chercher désespérément un adaptateur HDMI/DP/USB-C', 'Desperate hunt for an HDMI/DP/USB-C adapter'],
  ["Tournée générale de café / Red Bull après 2h du mat'", 'Emergency coffee or energy drink round after 2 AM'],
  ['Lancer un vieux jeu rétro non prévu au planning', 'Everyone pivots to an unplanned retro game'],
  ["Quelqu'un s'installe au mauvais poste sur le plan", 'Someone sits at the wrong seat on the floorplan'],
  ["Tour PC tellement RGB qu'elle éclaire toute la pièce", 'PC rig RGB bright enough to light the whole room'],
  ['Caler une table bancale avec du carton', 'Shimming a wobbly table with cardboard'],
  ['Un plat maison déclenche une ovation unanime', 'Home-cooked LAN meal earns a standing ovation'],
  ['Écran bleu (BSOD) ou driver GPU qui plante', 'Blue screen (BSOD) or GPU driver crash'],
  ['Remontada après avoir été mené largement', 'Insane comeback win after trailing badly'],
  ['Spaghetti de câbles sous la table centrale', 'Certified cable spaghetti monster under the table'],
  ['Télécharger 30 Go de mise à jour sur place', 'Downloading a 30 GB patch at the venue'],
  ['Chaise qui grince à chaque mouvement', 'One squeaky chair everyone hears'],
  ['Finir une égalité au couteau / pile ou face', 'Settle a tie with a knife round or coin flip'],
  ["Voir le soleil se lever avant d'aller dormir", 'Catching the sunrise before going to bed'],
  ['Photobomb réussi sur le #LoveWall ou Flash LAN', 'Epic photobomb caught on #LoveWall or Flash LAN'],
  ["L'équipe outsider élimine le favori du tournoi", 'Tournament underdog knocks out the top seed'],
  ["Attroupement autour d'un duel d'échecs tendu", 'Crowd gathers around a tense chess duel'],
  ['Utiliser un carton / cahier comme tapis de souris', 'Using cardboard or a notebook as a mousepad'],
]

const FR_TO_EN = new Map<string, string>(BINGO_PRESET_PAIRS.map(([fr, en]) => [fr, en]))
const EN_TO_FR = new Map<string, string>(BINGO_PRESET_PAIRS.map(([fr, en]) => [en, fr]))

export function localizeBingoLabel(label: string, language: string): string {
  const isFr = language.toLowerCase().startsWith('fr')
  return isFr ? (EN_TO_FR.get(label) ?? label) : (FR_TO_EN.get(label) ?? label)
}
