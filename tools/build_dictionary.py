"""Build paged exam packs from a local, pinned ECDICT CSV. Python 3.9+."""
import argparse
import csv
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
TAGS = {"cet4", "cet6", "ielts", "toefl", "ky", "gre"}
POS = r"(?:vi|vt|v|n|adj|a|adv|ad|prep|pron|conj|art|num|int|interj)\."
HAN = re.compile(r"[\u3400-\u9fff]{2,10}$")


def build(source, destination):
    destination.mkdir(parents=True, exist_ok=True)
    cues = json.loads((BASE / "data/cues.json").read_text("utf8"))
    counts, pages, batch = Counter(), [], []

    def flush():
        name = f"pack-{len(pages):03}.json"
        data = json.dumps(batch, ensure_ascii=False, separators=(",", ":")).encode()
        (destination / name).write_bytes(data)
        pages.append({"file": name, "count": len(batch), "sha256": hashlib.sha256(data).hexdigest()})
        batch.clear()

    with source.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            word = row["word"]
            tags = sorted(TAGS.intersection(row["tag"].split()))
            if not tags or not re.fullmatch(r"[a-z]+(?:[-' ][a-z]+)*", word):
                continue
            translation = row["translation"].replace("\\n", "\n")
            aliases, pos, senses = set(), [], {}
            for line in translation.splitlines():
                match = re.match(rf"^({POS})\s*(.+)", line)
                if match:
                    pos.append(match[1])
                    for candidate in re.split(r"[,，;；、]", match[2]):
                        term = candidate.strip()
                        if HAN.fullmatch(term):
                            aliases.add(term)
                            senses.setdefault(term, set()).add(match[1])
            cues_for_word = cues.get(word, {})
            aliases.update(cues_for_word)
            freq = int(row["frq"] or row["bnc"] or 0)
            forms = dict(item.split(":", 1) for item in row["exchange"].split("/") if ":" in item)
            root = forms.get("0", word)
            entry = dict(id="ec:"+word, word=word, lemma=root if re.fullmatch(r"[a-z]+(?:[-' ][a-z]+)*", root) else word, phonetic=row["phonetic"],
                         pos=" / ".join(dict.fromkeys(pos)), zh=translation, en=row["definition"].replace("\\n", "\n"),
                         exams=tags, frequency=freq, difficulty=1 if 0 < freq <= 3000 else 2 if 0 < freq <= 8000 else 3,
                         forms=row["exchange"], aliases=sorted(aliases), cues=cues_for_word,
                         senses={term: " / ".join(sorted(parts)) for term, parts in senses.items()})
            counts.update(tags)
            batch.append(entry)
            if len(batch) == 200:
                flush()
    if batch:
        flush()
    manifest = dict(version=hashlib.sha256("".join(p["sha256"] for p in pages).encode()).hexdigest()[:16],
                    counts=counts, pages=pages)
    (destination / "index.json").write_text(json.dumps(manifest, indent=2), encoding="utf8")
    print(sum(p["count"] for p in pages), dict(counts))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("csv", type=Path)
    parser.add_argument("--output", type=Path, default=BASE / "data/packs")
    args = parser.parse_args()
    build(args.csv, args.output)
