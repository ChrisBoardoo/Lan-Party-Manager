"""Shared collaborative LAN Bingo grid helpers & bilingual prompts."""
from __future__ import annotations

from typing import Dict, List, Sequence

PEER_VOTES_REQUIRED = 2

BINGO_PRESETS: list[dict[str, str]] = [
    {"key": "missing_ethernet", "fr": "Quelqu'un a oublié son câble RJ45", "en": "Someone forgot their Ethernet cable"},
    {"key": "windows_update", "fr": "Windows Update force un reboot en pleine partie", "en": "Windows Update forces a mid-match reboot"},
    {"key": "cold_pizza_3am", "fr": "Part de pizza froide mangée à 3h du matin", "en": "Cold pizza slice eaten at 3 AM"},
    {"key": "1vx_clutch", "fr": "Clutch 1v3+ héroïque sous les cris de la salle", "en": "Heroic 1v3+ clutch cheered by the room"},
    {"key": "zero_round_loss", "fr": "Prendre une bulle (0 manche gagnée) en tournoi", "en": "Lose a tournament match without winning a round"},
    {"key": "keyboard_nap", "fr": "Quelqu'un s'endort sur sa chaise ou son clavier", "en": "Someone falls asleep at their desk"},
    {"key": "power_strip_oops", "fr": "Une multiprise saute ou est débranchée par erreur", "en": "Someone accidentally unplugs a power strip"},
    {"key": "forgot_headset", "fr": "Oubli de casque ou micro muet pendant 10 min", "en": "Forgot headset or talked muted for 10 mins"},
    {"key": "ping_spike", "fr": "Pic de ping à 200+ ms pendant un teamfight", "en": "200+ ms ping spike during a teamfight"},
    {"key": "teamkill", "fr": "Teamkill ou flash alliée légendaire", "en": "Legendary teamkill or team flash"},
    {"key": "pizza_tower", "fr": "Tour d'au moins 4 boîtes à pizza / cartons empilés", "en": "Tower of at least 4 stacked pizza boxes"},
    {"key": "rage_alt_f4", "fr": "Alt+F4 théâtral devant témoins", "en": "Theatrical Alt+F4 witnessed by the crew"},
    {"key": "wrong_adapter", "fr": "Chercher désespérément un adaptateur HDMI/DP/USB-C", "en": "Desperate hunt for an HDMI/DP/USB-C adapter"},
    {"key": "3am_coffee", "fr": "Tournée générale de café / Red Bull après 2h du mat'", "en": "Emergency coffee or energy drink round after 2 AM"},
    {"key": "retro_detour", "fr": "Lancer un vieux jeu rétro non prévu au planning", "en": "Everyone pivots to an unplanned retro game"},
    {"key": "seat_steal", "fr": "Quelqu'un s'installe au mauvais poste sur le plan", "en": "Someone sits at the wrong seat on the floorplan"},
    {"key": "rgb_overload", "fr": "Tour PC tellement RGB qu'elle éclaire toute la pièce", "en": "PC rig RGB bright enough to light the whole room"},
    {"key": "table_wobble", "fr": "Caler une table bancale avec du carton", "en": "Shimming a wobbly table with cardboard"},
    {"key": "chef_ovation", "fr": "Un plat maison déclenche une ovation unanime", "en": "Home-cooked LAN meal earns a standing ovation"},
    {"key": "screen_crash", "fr": "Écran bleu (BSOD) ou driver GPU qui plante", "en": "Blue screen (BSOD) or GPU driver crash"},
    {"key": "comeback_victory", "fr": "Remontada après avoir été mené largement", "en": "Insane comeback win after trailing badly"},
    {"key": "cable_spaghetti", "fr": "Spaghetti de câbles sous la table centrale", "en": "Certified cable spaghetti monster under the table"},
    {"key": "last_min_patch", "fr": "Télécharger 30 Go de mise à jour sur place", "en": "Downloading a 30 GB patch at the venue"},
    {"key": "chair_squeak", "fr": "Chaise qui grince à chaque mouvement", "en": "One squeaky chair everyone hears"},
    {"key": "draw_knife_round", "fr": "Finir une égalité au couteau / pile ou face", "en": "Settle a tie with a knife round or coin flip"},
    {"key": "sun_surprise", "fr": "Voir le soleil se lever avant d'aller dormir", "en": "Catching the sunrise before going to bed"},
    {"key": "photo_bomber", "fr": "Photobomb réussi sur le #LoveWall ou Flash LAN", "en": "Epic photobomb caught on #LoveWall or Flash LAN"},
    {"key": "underdog_upset", "fr": "L'équipe outsider élimine le favori du tournoi", "en": "Tournament underdog knocks out the top seed"},
    {"key": "chess_crowd", "fr": "Attroupement autour d'un duel d'échecs tendu", "en": "Crowd gathers around a tense chess duel"},
    {"key": "missing_mousepad", "fr": "Utiliser un carton / cahier comme tapis de souris", "en": "Using cardboard or a notebook as a mousepad"},
]


def bingo_lines(grid_size: int) -> List[List[int]]:
    """Return every winning row, column, and diagonal as lists of cell positions."""
    n = grid_size if grid_size in (3, 4) else 4
    lines: List[List[int]] = []
    # Rows
    for r in range(n):
        lines.append([r * n + c for c in range(n)])
    # Columns
    for c in range(n):
        lines.append([r * n + c for r in range(n)])
    # Diagonals
    lines.append([i * n + i for i in range(n)])
    lines.append([i * n + (n - 1 - i) for i in range(n)])
    return lines


def completed_line_indices(cells: Sequence) -> List[int]:
    """Return sorted indices into `bingo_lines(grid_size)` where every cell is validated."""
    if not cells:
        return []
    grid_size = cells[0].grid_size or 4
    by_pos: Dict[int, object] = {c.position: c for c in cells}
    out: List[int] = []
    for idx, line in enumerate(bingo_lines(grid_size)):
        if all((cell := by_pos.get(p)) is not None and cell.status == "validated" for p in line):
            out.append(idx)
    return out
