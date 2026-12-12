"""The daily booster (cards.ensure_grants, cards_rules.DAILY_*).

The rules pinned here (md/2.features/retention_quotidienne.md §9, decided by
CrossWax on 2026-11-16):
- the first thing a member does with the crew on a local day pays one
  Souvenirs booster of DAILY_BOOSTER_SIZE cards: a chat message xp.py would
  count, a reaction on a photo or a message, a planning vote, an accepted card
  trade; since 2026-11-24 (§11 (a)) any interaction: a photo sent, an
  invitation answered, a game proposed, an "I own one", a chess challenge,
  move or line. Never more than one a day;
- the same list for every crew, and every member, at the LAN or not;
- counted from the day the feature reached the instance (no backfill), at most
  DAILY_CATCH_UP_DAYS back, and only from decks locked by the end of that day;
- since 2026-11-25 (§15), drawn per member where they miss the most: the
  locked Souvenir decks or the latest LAN's Players, weighted by the cards
  missing — commons first, Epics once every common of both is there. No deck:
  Players. Which deck: the newest lock still missing a card. Nothing left in
  either, Epics included: no booster. The Epic's chance stays 3 %.
"""
from datetime import date, datetime, time, timedelta

import cards
import database
import models
from cards_rules import DAILY_BOOSTER_SIZE, DAILY_CATCH_UP_DAYS, EPIC_RATES
from conftest import run_concurrently
from test_cards import _h, _me, _open, _Rng, _set, _today, lan  # noqa: F401
from test_cards_souvenirs import _api, _draft, _locked, _ok


# ── Helpers ───────────────────────────────────────────────────────────────────

def _at(day: date) -> datetime:
    """Noon of a local day, as the naive UTC the app stores (UTC instance)."""
    return datetime.combine(day, time(12))


def _since(day: date) -> None:
    s = database.SessionLocal()
    try:
        row = s.query(models.AppSetting).filter(models.AppSetting.key == "cards_daily_since").first()
        if row:
            row.value = day.isoformat()
        else:
            s.add(models.AppSetting(key="cards_daily_since", value=day.isoformat()))
        s.commit()
    finally:
        s.close()


def _deck(client, lan, *, locked_days_ago=30):
    """The LAN's deck, locked `locked_days_ago` days ago. Returns its photo ids."""
    deck, ids = _locked(client, lan)
    s = database.SessionLocal()
    try:
        s.get(models.SouvenirDeck, deck["id"]).locked_at = datetime.utcnow() - timedelta(days=locked_days_ago)
        s.commit()
    finally:
        s.close()
    return ids


def _add(*rows):
    s = database.SessionLocal()
    try:
        s.add_all(rows)
        s.commit()
        return [r.id for r in rows]
    finally:
        s.close()


def _chat(lan, who, day, content="Salut la crew"):
    at = _at(day)
    _add(models.ChatMessage(event_id=lan["event_id"], user_id=lan["ids"][who], content=content,
                            created_at=at, updated_at=at))


def _paid_days(lan, who):
    s = database.SessionLocal()
    try:
        return sorted(
            date.fromordinal(source_id) for (source_id,) in s.query(models.CardBooster.source_id).filter(
                models.CardBooster.owner_id == lan["ids"][who], models.CardBooster.source_type == "daily",
            ).all()
        )
    finally:
        s.close()


def _daily_boosters(client, lan, who):
    return [b for b in _me(client, lan, who)["boosters"] if b["source_type"] == "daily"]


def _daily_kinds(lan, who):
    """{day: "souvenirs" | "members"} of the member's daily boosters."""
    s = database.SessionLocal()
    try:
        return {
            date.fromordinal(source_id): kind for source_id, kind in s.query(
                models.CardBooster.source_id, models.CardBooster.kind,
            ).filter(
                models.CardBooster.owner_id == lan["ids"][who], models.CardBooster.source_type == "daily",
            ).all()
        }
    finally:
        s.close()


BOTH = ("common", "epic")


def _hold_everything(lan, who, event_id, *, but_epic_of=None, rarities=BOTH, but_last_commons=0):
    """Give `who` every card of the deck in `rarities` (minus one Epic, or minus
    the commons of the deck's last `but_last_commons` cards — the lock's own
    booster draws the first ones under _Rng). Returns the deck's face ids."""
    s = database.SessionLocal()
    try:
        faces = [face_id for (face_id,) in s.query(models.CardFace.id).filter(
            models.CardFace.event_id == event_id, models.CardFace.kind == "souvenir",
        ).order_by(models.CardFace.position).all()]
        skipped = set(faces[len(faces) - but_last_commons:]) if but_last_commons else set()
        for face_id in faces:
            for rarity in rarities:
                if (rarity == "epic" and face_id == but_epic_of) or (rarity == "common" and face_id in skipped):
                    continue
                s.add(models.Card(owner_id=lan["ids"][who], face_id=face_id, slot=1, rarity=rarity, kind="pulled"))
        s.commit()
        return faces
    finally:
        s.close()


def _hold_players(lan, who, *, rarities=BOTH, but=()):
    """Give `who` the LAN's Players cards in `rarities`: the others' commons
    (never one's own: that's the signature card) and every attendee's Epic,
    their own included (they were there). `but`: names left out. nina wasn't
    at the LAN."""
    s = database.SessionLocal()
    try:
        owner = lan["ids"][who]
        for name, user_id in lan["ids"].items():
            if name == "nina" or name in but:
                continue
            face = s.query(models.CardFace).filter(
                models.CardFace.event_id == lan["event_id"], models.CardFace.user_id == user_id,
            ).first()
            if face is None:
                face = models.CardFace(event_id=lan["event_id"], kind="member", user_id=user_id, username=name)
                s.add(face)
                s.flush()
            for rarity in rarities:
                if rarity == "common" and user_id == owner:
                    continue
                s.add(models.Card(owner_id=owner, face_id=face.id, slot=1, rarity=rarity, kind="pulled"))
        s.commit()
    finally:
        s.close()


# ── Rules ─────────────────────────────────────────────────────────────────────

def test_a_small_booster_with_a_rare_epic():
    assert DAILY_BOOSTER_SIZE == 2 and EPIC_RATES["daily"] == 0.03
    assert 1 <= DAILY_CATCH_UP_DAYS <= 14


# ── Earning it ────────────────────────────────────────────────────────────────

def test_a_chat_message_pays_one_small_souvenirs_booster_a_day(client, lan, monkeypatch):
    # Alice misses 19 Souvenirs and 6 Players commons after the lock's and the
    # LAN's boosters: a roll of 0.5 lands on Souvenirs (and on no Epic).
    monkeypatch.setattr(cards, "_rng", _Rng(0.5))
    today = _today()
    _since(today - timedelta(days=10))
    _deck(client, lan)
    _chat(lan, "alice", today, "Bien rentrés ?")
    _chat(lan, "alice", today, "On remet ça en mars")

    got = _daily_boosters(client, lan, "alice")
    assert len(got) == 1
    b = got[0]
    assert (b["kind"], b["size"], b["epic_rate"], b["event_id"]) == (
        "souvenirs", DAILY_BOOSTER_SIZE, EPIC_RATES["daily"], lan["event_id"],
    )
    assert _me(client, lan, "alice")["daily"] == {"status": "earned", "size": DAILY_BOOSTER_SIZE}
    assert len(_daily_boosters(client, lan, "alice")) == 1  # a second visit adds nothing
    assert _paid_days(lan, "alice") == [today]

    opened = _open(client, lan, "alice", b["id"])
    assert opened.status_code == 200, opened.text
    assert len(opened.json()["cards"]) == DAILY_BOOSTER_SIZE


def test_nothing_done_today_is_waiting(client, lan):
    _since(_today() - timedelta(days=10))
    _deck(client, lan)
    assert _daily_boosters(client, lan, "bob") == []
    assert _me(client, lan, "bob")["daily"] == {"status": "waiting", "size": DAILY_BOOSTER_SIZE}


def test_every_action_with_the_crew_counts_once_per_day(client, lan):
    """One action of each kind, each on its own day: a booster for each day.
    Two on the same day still pay one."""
    today = _today()
    _since(today - timedelta(days=10))
    photo_ids = _deck(client, lan)
    alice, bob = lan["ids"]["alice"], lan["ids"]["bob"]
    days = [today - timedelta(days=n) for n in range(6)]
    (message_id,) = _add(models.ChatMessage(event_id=lan["event_id"], user_id=bob, content="GG à tous",
                                            created_at=_at(days[5]), updated_at=_at(days[5])))
    # Proposing a game counts too (§11 (a)): bob's, the day of his message.
    (block_id,) = _add(models.ScheduleBlock(event_id=lan["event_id"], game="ARAM", created_by=bob,
                                            created_at=_at(days[5])))
    _add(
        models.MediaReaction(media_id=photo_ids[0], user_id=alice, emoji="🔥", created_at=_at(days[1])),
        models.ChatMessageReaction(message_id=message_id, user_id=alice, emoji="👍", created_at=_at(days[2])),
        models.BlockVote(block_id=block_id, user_id=alice, slot_start=_at(days[0]), available=True,
                         created_at=_at(days[3])),
        models.CardTrade(proposer_id=bob, recipient_id=alice, status="accepted", expires_at=_at(today),
                         decided_at=_at(days[4])),
        # Same day as the photo reaction: still one booster that day.
        models.MediaReaction(media_id=photo_ids[1], user_id=alice, emoji="😂", created_at=_at(days[1])),
    )
    _chat(lan, "alice", days[0])

    _me(client, lan, "alice")
    assert _paid_days(lan, "alice") == sorted(days[:5])
    # The trade counts for both sides; bob's message from 5 days ago too.
    _me(client, lan, "bob")
    assert _paid_days(lan, "bob") == sorted([days[4], days[5]])


def test_any_interaction_counts_since_2026_11_24(client, lan):
    """§11 (a): any interaction with the crew pays the day, still one booster a
    day. A photo sent, an invitation answered, a game proposed in the planning,
    an "I own one" on the merch (merch on only). Chess is in test_duels."""
    today = _today()
    _since(today - timedelta(days=10))
    _deck(client, lan)
    alice = lan["ids"]["alice"]
    days = [today - timedelta(days=n) for n in range(5)]
    (other_lan,) = _add(models.LanEvent(title="LAN #3", start_date=today + timedelta(days=100),
                                        end_date=today + timedelta(days=103), created_by=lan["ids"]["founder"]))
    (item_id,) = _add(models.MerchItem(name="T-shirt", link_url="https://shop.example/t"))
    _add(
        models.MediaItem(filename="a.webp", original_name="a.jpg", file_type="image", mime_type="image/webp",
                         file_size=10, url="/uploads/a.webp", uploaded_by=alice, created_at=_at(days[0])),
        models.EventRSVP(event_id=other_lan, user_id=alice, status="in", created_at=_at(days[1])),
        models.ScheduleBlock(event_id=lan["event_id"], game="ARAM", created_by=alice, created_at=_at(days[2])),
        models.MerchOwned(item_id=item_id, user_id=alice, created_at=_at(days[3])),
        # A second thing the same day as the photo: still one booster.
        models.MediaItem(filename="b.webp", original_name="b.jpg", file_type="image", mime_type="image/webp",
                         file_size=10, url="/uploads/b.webp", uploaded_by=alice, created_at=_at(days[0])),
    )

    # Merch off (its default): the "I own one" doesn't count.
    _me(client, lan, "alice")
    assert _paid_days(lan, "alice") == sorted(days[:3])

    # Merch on: that day is paid at the next visit (inside the catch-up window).
    _set(client, lan["tok"]["founder"], "merch_enabled", "true")
    _me(client, lan, "alice")
    assert _paid_days(lan, "alice") == sorted(days[:4])
    assert _paid_days(lan, "bob") == []


def test_a_chat_picture_and_a_poll_vote_count(client, lan):
    """Lot 3 of the chat: a photo or a GIF sent in it (even without a caption,
    which is no message xp.py counts) and a vote on one of its polls."""
    today = _today()
    _since(today - timedelta(days=10))
    _deck(client, lan)
    alice, bob = lan["ids"]["alice"], lan["ids"]["bob"]
    days = [today - timedelta(days=n) for n in range(2)]
    _add(models.ChatMessage(event_id=lan["event_id"], user_id=alice, content="", image_url="/uploads/chat/a.webp",
                            created_at=_at(days[0]), updated_at=_at(days[0])))
    (poll,) = _add(models.ChatMessage(event_id=lan["event_id"], user_id=bob, content="ARAM ?",
                                      created_at=_at(days[1]), updated_at=_at(days[1])))
    (choice,) = _add(models.ChatPollOption(message_id=poll, position=0, label="Oui"))
    _add(models.ChatPollVote(message_id=poll, option_id=choice, user_id=alice, created_at=_at(days[1])))
    _me(client, lan, "alice")
    assert _paid_days(lan, "alice") == sorted(days)


def test_a_trade_offered_but_not_accepted_doesnt_count(client, lan):
    today = _today()
    _since(today - timedelta(days=10))
    _deck(client, lan)
    _add(models.CardTrade(proposer_id=lan["ids"]["bob"], recipient_id=lan["ids"]["alice"], status="declined",
                          expires_at=_at(today), decided_at=_at(today)))
    assert _daily_boosters(client, lan, "alice") == []


def test_a_short_or_repeated_message_doesnt_count(client, lan):
    today = _today()
    _since(today - timedelta(days=10))
    _deck(client, lan)
    _chat(lan, "alice", today - timedelta(days=2), "Ce soir ?")
    _chat(lan, "alice", today - timedelta(days=1), "Ce soir ?")  # the same again
    _chat(lan, "alice", today, "ok")  # under CHAT_MIN_CHARS
    _me(client, lan, "alice")
    assert _paid_days(lan, "alice") == [today - timedelta(days=2)]


def test_a_member_who_wasnt_at_the_lan_earns_it_too(client, lan):
    """The daily booster is for everyone: it's how a newcomer discovers the
    LAN they missed. (The lock's Souvenirs booster stays the attendees'.)"""
    _since(_today() - timedelta(days=10))
    _deck(client, lan)
    _chat(lan, "nina", _today())
    got = _daily_boosters(client, lan, "nina")
    assert len(got) == 1 and _open(client, lan, "nina", got[0]["id"]).status_code == 200


# ── When it counts from ───────────────────────────────────────────────────────

def test_no_backfill_before_the_feature_reached_the_instance(client, lan):
    """No `cards_daily_since` yet: the first visit writes today, and yesterday's
    chat earns nothing."""
    today = _today()
    _deck(client, lan)
    _chat(lan, "alice", today - timedelta(days=1), "Hier soir c'était fou")
    assert _daily_boosters(client, lan, "alice") == []
    s = database.SessionLocal()
    try:
        assert s.query(models.AppSetting.value).filter(models.AppSetting.key == "cards_daily_since").scalar() \
            == today.isoformat()
    finally:
        s.close()
    _chat(lan, "alice", today)
    assert len(_daily_boosters(client, lan, "alice")) == 1


def test_a_visit_looks_back_a_bounded_number_of_days(client, lan):
    today = _today()
    _since(today - timedelta(days=60))
    _deck(client, lan, locked_days_ago=60)
    too_old = today - timedelta(days=DAILY_CATCH_UP_DAYS)
    oldest_paid = today - timedelta(days=DAILY_CATCH_UP_DAYS - 1)
    _chat(lan, "alice", too_old, "Message trop ancien")
    _chat(lan, "alice", oldest_paid, "Message encore dans la fenêtre")
    _me(client, lan, "alice")
    assert _paid_days(lan, "alice") == [oldest_paid]


def test_no_deck_draws_players_and_a_deck_locked_today_doesnt_pay_last_week(client, lan, monkeypatch):
    """Players while no deck is locked (§15, 2026-11-25: until then, no deck
    meant no booster). A deck locked today pays today, not two days ago."""
    monkeypatch.setattr(cards, "_rng", _Rng(0.0))  # Souvenirs whenever one is missing
    today = _today()
    _since(today - timedelta(days=10))
    _locked(client, lan)  # locked now
    _chat(lan, "alice", today - timedelta(days=2), "Vivement le deck")
    _chat(lan, "alice", today, "Le deck est là !")
    _me(client, lan, "alice")
    assert _daily_kinds(lan, "alice") == {today - timedelta(days=2): "members", today: "souvenirs"}


def test_without_a_deck_the_daily_booster_is_players(client, lan):
    _since(_today() - timedelta(days=10))
    _chat(lan, "alice", _today())
    (b,) = _daily_boosters(client, lan, "alice")
    assert (b["kind"], b["size"], b["epic_rate"], b["event_id"]) == (
        "members", DAILY_BOOSTER_SIZE, EPIC_RATES["daily"], lan["event_id"],
    )
    assert _me(client, lan, "alice")["daily"] == {"status": "earned", "size": DAILY_BOOSTER_SIZE}
    opened = _open(client, lan, "alice", b["id"])
    assert opened.status_code == 200, opened.text
    assert len(opened.json()["cards"]) == DAILY_BOOSTER_SIZE


def test_nothing_to_draw_from_means_no_daily_booster(client, lan):
    """No locked deck, and nobody else at the latest LAN: nothing to talk about."""
    s = database.SessionLocal()
    try:
        s.query(models.EventRSVP).filter(models.EventRSVP.user_id != lan["ids"]["alice"]).update({"status": "out"})
        s.commit()
    finally:
        s.close()
    _since(_today() - timedelta(days=10))
    _chat(lan, "alice", _today())
    me = _me(client, lan, "alice")
    assert me["daily"] is None and _paid_days(lan, "alice") == []


# ── The weighted draw ─────────────────────────────────────────────────────────

def test_the_draw_follows_the_share_of_missing_commons(client, lan, monkeypatch):
    """3 Souvenirs and 1 Players common missing: Souvenirs 3 times in 4. A roll
    under 0.75 is Souvenirs, over it Players."""
    today = _today()
    _since(today - timedelta(days=10))
    _deck(client, lan)
    for who in ("alice", "bob"):
        # The lock's booster (the deck's first five) and the LAN's (its first
        # two others, founder first) leave these gaps: the deck's last three, hal.
        _hold_everything(lan, who, lan["event_id"], rarities=("common",), but_last_commons=3)
        _hold_players(lan, who, rarities=("common",), but=("hal",))
        _chat(lan, who, today)

    monkeypatch.setattr(cards, "_rng", _Rng(0.74))
    _me(client, lan, "alice")
    monkeypatch.setattr(cards, "_rng", _Rng(0.76))
    _me(client, lan, "bob")
    assert _daily_kinds(lan, "alice") == {today: "souvenirs"}
    assert _daily_kinds(lan, "bob") == {today: "members"}


def test_commons_first_then_the_epics(client, lan, monkeypatch):
    """Every Souvenirs common but no Players: Players, even on the roll that
    favours Souvenirs. Every common of both: the Epics count, and Souvenirs
    come back."""
    monkeypatch.setattr(cards, "_rng", _Rng(0.0))
    today = _today()
    _since(today - timedelta(days=10))
    _deck(client, lan)
    _hold_everything(lan, "alice", lan["event_id"], rarities=("common",))
    _hold_everything(lan, "bob", lan["event_id"], rarities=("common",))
    _hold_players(lan, "bob", rarities=("common",))
    for who in ("alice", "bob"):
        _chat(lan, who, today)
        _me(client, lan, who)
    assert _daily_kinds(lan, "alice") == {today: "members"}
    assert _daily_kinds(lan, "bob") == {today: "souvenirs"}


def test_the_epic_chance_is_the_same_on_both_sides(client, lan, monkeypatch):
    """CrossWax, 2026-11-25: the weighting picks the collection, never the
    Epic's chance. A roll just under 3 % gives an Epic last, Players or
    Souvenirs alike; at 3 % it doesn't."""
    today = _today()
    _since(today - timedelta(days=10))

    def rarities(who):
        (b,) = _daily_boosters(client, lan, who)
        assert b["epic_rate"] == EPIC_RATES["daily"]
        opened = _open(client, lan, who, b["id"]).json()["cards"]
        return b["kind"], [c["rarity"] for c in sorted(opened, key=lambda c: c["slot"])]

    monkeypatch.setattr(cards, "_rng", _Rng(EPIC_RATES["daily"] - 1e-9))
    _chat(lan, "alice", today)
    assert rarities("alice") == ("members", ["common", "epic"])  # no deck yet: Players

    monkeypatch.setattr(cards, "_rng", _Rng(EPIC_RATES["daily"]))
    _chat(lan, "bob", today)
    assert rarities("bob") == ("members", ["common", "common"])

    _locked(client, lan)  # far more Souvenirs missing than Players: a low roll is Souvenirs
    monkeypatch.setattr(cards, "_rng", _Rng(EPIC_RATES["daily"] - 1e-9))
    _chat(lan, "carol", today)
    assert rarities("carol") == ("souvenirs", ["common", "epic"])


# ── Nothing left to collect ───────────────────────────────────────────────────

def test_complete_means_both_collections_epics_included(client, lan, monkeypatch):
    # No Epic in the LAN's and the lock's boosters: they'd fill a gap at random.
    monkeypatch.setattr(cards, "_rng", _Rng(0.99))
    today = _today()
    _since(today - timedelta(days=10))
    _deck(client, lan)
    _hold_everything(lan, "alice", lan["event_id"])
    _hold_players(lan, "alice")
    _chat(lan, "alice", today)
    me = _me(client, lan, "alice")
    assert me["daily"] == {"status": "complete", "size": DAILY_BOOSTER_SIZE}
    assert _paid_days(lan, "alice") == []

    # Every Souvenir; every Player but one Epic: still something to collect.
    _hold_everything(lan, "bob", lan["event_id"])
    _hold_players(lan, "bob", rarities=("common",))
    _hold_players(lan, "bob", rarities=("epic",), but=("hal",))
    _chat(lan, "bob", today)
    _me(client, lan, "bob")
    assert _daily_kinds(lan, "bob") == {today: "members"}

    # Every Player; every Souvenir but one Epic: the same, on the other side.
    faces = _hold_everything(lan, "carol", lan["event_id"], rarities=("common",))
    _hold_everything(lan, "carol", lan["event_id"], rarities=("epic",), but_epic_of=faces[0])
    _hold_players(lan, "carol")
    _chat(lan, "carol", today)
    _me(client, lan, "carol")
    assert _daily_kinds(lan, "carol") == {today: "souvenirs"}


def test_the_newest_deck_first_then_an_older_one_not_completed(client, lan, monkeypatch):
    monkeypatch.setattr(cards, "_rng", _Rng(0.0))  # Souvenirs whenever one is missing
    today = _today()
    _since(today - timedelta(days=10))
    _deck(client, lan, locked_days_ago=30)
    # An older LAN, its deck locked more recently (an admin catching up).
    (old_id,) = _add(models.LanEvent(title="LAN #1", start_date=today - timedelta(days=200),
                                     end_date=today - timedelta(days=197), created_by=lan["ids"]["founder"]))
    older = dict(lan, event_id=old_id)
    _draft(client, older, 24)
    deck = _ok(_api(client, older, "founder", "post", f"/decks/{old_id}/lock"))
    s = database.SessionLocal()
    try:
        s.get(models.SouvenirDeck, deck["id"]).locked_at = datetime.utcnow() - timedelta(days=20)
        s.commit()
    finally:
        s.close()

    _chat(lan, "alice", today)
    assert [b["event_id"] for b in _daily_boosters(client, lan, "alice")] == [old_id]  # the newest lock

    _hold_everything(lan, "bob", old_id)
    _chat(lan, "bob", today)
    assert [b["event_id"] for b in _daily_boosters(client, lan, "bob")] == [lan["event_id"]]


# ── Races ─────────────────────────────────────────────────────────────────────

def test_two_visits_at_once_pay_one_booster(client, lan):
    """Two tabs opening LPM at the same instant: the unique (owner, "daily",
    day) makes the loser roll back and find the winner's booster."""
    _since(_today() - timedelta(days=10))
    _deck(client, lan)
    _chat(lan, "alice", _today())

    def visit():
        return client.get("/api/cards/me", headers=_h(lan, "alice"))

    assert all(r.status_code == 200 for r in run_concurrently(visit, visit))
    assert _paid_days(lan, "alice") == [_today()]
