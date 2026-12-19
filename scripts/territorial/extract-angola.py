#!/usr/bin/env python3
"""Extract municipality identities from a locally saved Lei 8/25 HTML annex.
Usage: python3 scripts/territorial/extract-angola.py annex.html > catalogue.json
No runtime network dependency. Output is a candidate, not legal certification.
"""
import hashlib
import json
import re
import sys
import unicodedata
from html.parser import HTMLParser
from pathlib import Path

class Rows(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.row = None
        self.cell = None
    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = []
    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)
    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None:
            self.row.append(" ".join("".join(self.cell).split()))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None

def key(s):
    # Comparação tolerante a variantes tipográficas do anexo
    # ("Cuanza - Norte"/"Cuanza Norte", "Cangan dala"/"Cangandala"):
    # só letras e dígitos, sem acentos. O nome guardado é o da
    # primeira ocorrência; variantes não criam registos novos.
    return "".join(c for c in unicodedata.normalize("NFD", s.casefold())
                   if not unicodedata.combining(c) and c.isalnum())

def extract(raw):
    parser = Rows()
    parser.feed(raw.decode("utf-8-sig"))
    provinces, municipalities, names = {}, {}, {}
    commune_code_mismatches = []
    for row in parser.rows:
        if not row or row[0] != "AO":
            continue
        if len(row) != 9:
            raise ValueError(f"Unexpected territorial row: {row!r}")
        country, letters, pnum, province, mnum, municipality, cnum, commune, full = row
        # O anexo transcrito tem gralhas na coluna impressa (AOMOO/AOCOO,
        # espaços). O código canónico deriva das colunas estruturadas;
        # divergências da coluna impressa ficam registadas, não fatais.
        printed = re.sub(r"\s+", "", full)
        canonical_full = country + letters + pnum + mnum + cnum
        if printed != canonical_full:
            commune_code_mismatches.append({"printed": full, "canonical": canonical_full})
        full = canonical_full
        if not province or not municipality:
            raise ValueError(f"Missing name: {row!r}")
        pcode, mcode = full[:7], full[:9]
        old = provinces.setdefault(pcode, province)
        if key(old) != key(province):
            raise ValueError(f"Conflicting province: {row!r}")
        record = municipalities.setdefault(mcode, {"code": mcode, "provinceCode": pcode,
            "province": old, "municipality": municipality})
        if key(record["municipality"]) != key(municipality):
            raise ValueError(f"Conflicting municipality: {row!r}")
        namekey = (pcode, key(municipality))
        if names.setdefault(namekey, mcode) != mcode:
            raise ValueError(f"Duplicate municipality name: {row!r}")
    if len(provinces) != 21 or len(municipalities) != 326:
        raise ValueError(f"Unexpected totals: {len(provinces)} provinces, {len(municipalities)} municipalities")
    return {"law": "8/25", "sourceSha256": hashlib.sha256(raw).hexdigest(),
            "certified": False,
            "provinces": [{"code": c, "name": provinces[c]} for c in sorted(provinces)],
            "communeCodeMismatches": commune_code_mismatches,
            "municipalities": sorted(municipalities.values(), key=lambda r: r["code"])}

if __name__ == "__main__":
    print(json.dumps(extract(Path(sys.argv[1]).read_bytes()), ensure_ascii=False, indent=2))
