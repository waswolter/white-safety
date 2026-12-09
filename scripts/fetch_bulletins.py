#!/usr/bin/env python3
"""White Safety: holt die aktuellen Lawinenlageberichte fuer Bayern, Tirol und
Graubuenden und schreibt sie vereinfacht als data.json (fuer die Testseite).

Aufruf: python3 -I fetch_bulletins.py <ausgabe/data.json>
Quellen:
  EAWS CAAMLv6: https://static.avalanche.report/eaws_bulletins/<D>/<D>-<REG>.de.json
  SLF CAAML:    https://aws.slf.ch/api/bulletin/caaml/de/json  (CC BY 4.0)
"""
import datetime as dt
import html
import json
import re
import sys
import urllib.request

UA = {"User-Agent": "white-safety-prototype/0.1", "Accept": "application/json"}
LEVEL = {"low": 1, "moderate": 2, "considerable": 3, "high": 4, "very_high": 5}
PROBLEM = {
    "new_snow": "Neuschnee",
    "wind_slab": "Triebschnee",
    "persistent_weak_layers": "Altschnee",
    "wet_snow": "Nassschnee",
    "gliding_snow": "Gleitschnee",
    "favourable_situation": "Günstige Situation",
    "no_distinct_avalanche_problem": "Kein ausgeprägtes Lawinenproblem",
    "cornices": "Wechten",
}
ASPECT = {"N": "N", "NE": "NO", "E": "O", "SE": "SO", "S": "S", "SW": "SW", "W": "W", "NW": "NW"}
ASP_ORDER = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"]
PERIOD = {"all_day": "", "earlier": "vormittags", "later": "nachmittags"}

SOURCES = {
    "Bayern": {"name": "Lawinenwarndienst Bayern", "url": "https://www.lawinenwarndienst.bayern.de",
               "license": "Daten über EAWS / avalanche.report"},
    "Tirol": {"name": "Lawinenwarndienst Tirol (Euregio)", "url": "https://lawinen.report",
              "license": "Daten über EAWS / avalanche.report"},
    "Graubünden": {"name": "WSL-Institut für Schnee- und Lawinenforschung SLF", "url": "https://www.slf.ch",
                   "license": "CC BY 4.0", "license_url": "https://creativecommons.org/licenses/by/4.0/"},
}


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))


def plain(s):
    if not s:
        return ""
    s = re.sub(r"<br\s*/?>|</p>|</li>|</h\d>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s).replace("\xa0", " ")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n\s*\n+", "\n", s)
    return "\n".join(l.strip() for l in s.split("\n")).strip()


def elev(e):
    e = e or {}
    lo, hi = e.get("lowerBound"), e.get("upperBound")
    fix = lambda v: "Waldgrenze" if v == "treeline" else (f"{v} m" if v else None)
    return fix(lo), fix(hi)


def norm(b):
    ratings = []
    for r in b.get("dangerRatings") or []:
        lo, hi = elev(r.get("elevation"))
        ratings.append({
            "level": LEVEL.get(r.get("mainValue")),
            "above": lo, "below": hi,
            "period": PERIOD.get(r.get("validTimePeriod"), ""),
            "sub": ((r.get("customData") or {}).get("CH") or {}).get("subdivision"),
        })
    probs = []
    for p in b.get("avalancheProblems") or []:
        lo, hi = elev(p.get("elevation"))
        asp = {ASPECT.get(a) for a in p.get("aspects") or []} - {None}
        probs.append({
            "type": p.get("problemType"),
            "name": PROBLEM.get(p.get("problemType"), p.get("problemType")),
            "aspects": [a for a in ASP_ORDER if a in asp],
            "above": lo, "below": hi,
            "period": PERIOD.get(p.get("validTimePeriod"), ""),
            "level": LEVEL.get(p.get("dangerRatingValue")),
            "size": p.get("avalancheSize"),
            "comment": plain(p.get("comment")),
        })
    # gleiche Probleme (z. B. vormittags/nachmittags) nicht doppelt zeigen
    seen, uniq = set(), []
    for p in probs:
        k = (p["type"], tuple(p["aspects"]), p["above"], p["below"], p["period"])
        if k not in seen:
            seen.add(k)
            uniq.append(p)
    act = b.get("avalancheActivity") or {}
    tend = b.get("tendency") or []
    return {
        "regions": [r.get("name") for r in b.get("regions") or []],
        "regionIDs": [r.get("regionID") for r in b.get("regions") or []],
        "published": b.get("publicationTime"),
        "validFrom": (b.get("validTime") or {}).get("startTime"),
        "validTo": (b.get("validTime") or {}).get("endTime"),
        "nextUpdate": b.get("nextUpdate"),
        "ratings": ratings,
        "problems": uniq,
        "highlights": plain(act.get("highlights") or b.get("highlights")),
        "activity": plain(act.get("comment")),
        "snowpack": plain((b.get("snowpackStructure") or {}).get("comment")),
        "tendency": "\n".join(filter(None, [plain(t.get("highlights")) or plain(t.get("comment")) for t in tend])),
        "tendencyType": next((t.get("tendencyType") for t in tend if t.get("tendencyType")), None),
    }


def eaws(code):
    """Neuesten veroeffentlichten Bericht holen: morgen (Abendausgabe), sonst heute."""
    today = dt.datetime.now(dt.timezone.utc).date()
    errs = []
    for d in (today + dt.timedelta(days=1), today, today - dt.timedelta(days=1)):
        ds = d.isoformat()
        try:
            data = get(f"https://static.avalanche.report/eaws_bulletins/{ds}/{ds}-{code}.de.json")
            return [norm(b) for b in data.get("bulletins") or []]
        except Exception as e:  # 404 = noch nicht erschienen
            errs.append(f"{ds}: {e}")
    raise RuntimeError("; ".join(errs))


def slf_graubuenden():
    data = get("https://aws.slf.ch/api/bulletin/caaml/de/json")
    out = []
    for b in data.get("bulletins") or []:
        regs = [r for r in b.get("regions") or [] if re.match(r"CH-(5|7|62)", r.get("regionID", ""))]
        if regs:
            b = dict(b, regions=regs)
            out.append(norm(b))
    return out


def main(path):
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    try:
        with open(path, encoding="utf-8") as f:
            old = json.load(f)
    except Exception:
        old = {"regions": {}}
    res = {"fetched": now, "regions": {}}
    jobs = {"Bayern": lambda: eaws("DE-BY"), "Tirol": lambda: eaws("AT-07"), "Graubünden": slf_graubuenden}
    ok = 0
    for name, fn in jobs.items():
        entry = dict(SOURCES[name])
        try:
            bl = fn()
            if not bl:
                raise RuntimeError("keine Berichte in der Antwort")
            entry.update(bulletins=bl, fetched=now, error=None)
            ok += 1
        except Exception as e:
            prev = (old.get("regions") or {}).get(name) or {}
            entry.update(bulletins=prev.get("bulletins", []), fetched=prev.get("fetched"),
                         error=f"Abruf fehlgeschlagen ({now}): {e}")
        res["regions"][name] = entry
    with open(path, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
    for n, e in res["regions"].items():
        print(n, len(e["bulletins"]), "Berichte", "FEHLER: " + e["error"] if e["error"] else "ok",
              "gueltig bis", e["bulletins"][0]["validTo"] if e["bulletins"] else "-")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "data.json"))
