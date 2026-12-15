"""Runs the real checks against samples/ and prints a compact table.

Usage:
    python selftest.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

import ekyc_core as core

ROOT = Path(__file__).resolve().parent
SAMPLES = ROOT / "samples"


def load(name: str) -> np.ndarray:
    return core.decode_image((SAMPLES / name).read_bytes())


def show(title: str, out: dict) -> None:
    print(f"\n=== {title} ===")
    print(f"decision   : {out['decision'].upper()}")
    print(f"reasons    : {', '.join(out['reasons']) or '-'}")
    idc = out["checks"]["id_number"]
    print(f"claimed    : {idc['claimed']}")
    print(f"on card    : {idc['on_card']}  (match={idc['match']}, readable={idc['readable']})")
    print(f"candidates : {idc['candidates']}")
    face = out["checks"]["face"]
    print(
        f"faces      : selfie={face['selfie_faces']} card={face['card_faces']} "
        f"similarity={face['similarity']} threshold={face['threshold']} match={face['match']}"
    )
    print(f"quality    : {out['checks']['quality']}")
    if idc["ocr_tokens"]:
        print(f"ocr tokens : {idc['ocr_tokens']}")


def main() -> int:
    selfie = load("selfie.png")
    front = load("ic_front.jpg")
    back = load("ic_back.jpg")

    print(f"selfie {selfie.shape}  front {front.shape}  back {back.shape}")

    cases = [
        ("1. number typed by user (040309-10-1691) — expect FAIL", "040309-10-1691", front, back),
        ("2. number that IS on the front card (550106-12-5821) — expect FAIL on face", "550106-12-5821", front, None),
        ("3. number on the back card (811201-06-5679-01)", "811201-06-5679-01", front, back),
    ]

    for title, claimed, f, b in cases:
        show(title, core.verify(selfie, f, claimed, b))

    # 4. pipeline sanity: the same selfie compared with itself must score ~1.0
    same = core.verify(selfie, selfie, "040309-10-1691", None)
    print("\n=== 4. selfie vs itself (pipeline sanity) ===")
    print(f"similarity : {same['checks']['face']['similarity']}  (must be ~1.0)")

    # 5. card vs card: same person on the card, so similarity must also be high
    card_vs_card = core.verify(front, front, "550106-12-5821", None)
    print("\n=== 5. card photo vs itself ===")
    print(f"similarity : {card_vs_card['checks']['face']['similarity']}  (must be ~1.0)")

    # 6. cross-person distance, for calibration evidence
    s = core.embed(core.align(selfie, max(core.detect_faces(selfie), key=lambda f: f.area)))
    c = core.embed(core.align(front, max(core.detect_faces(front), key=lambda f: f.area)))
    print(f"\ncross-person cosine (selfie vs card) : {core.cosine(s, c):.4f}")

    # 7. decision policy — synthetic, no images needed
    print("\n=== 6. decision policy (pass / review-band / fail) ===")

    def mk(sim, num_ok=True, name_ok=True, readable=True):
        name_status = "match" if name_ok else "mismatch"
        return {
            "id_number": {
                "claimed": "990101145678",
                "on_card": "990101145678" if num_ok else None,
                "match": num_ok,
                "readable": readable,
                "candidates": [],
            },
            "name": {
                "claimed": "Leong SK",
                "on_card": "LEONG SENG KHUAN",
                "score": 1.0 if name_ok else 0.0,
                "match": name_ok,
                "status": name_status,
                "checked": True,
            },
            "face": {
                "selfie_faces": 1,
                "card_faces": 1,
                "similarity": sim,
                "threshold": core.DEFAULT_THRESHOLD,
                "match": sim >= core.DEFAULT_THRESHOLD,
            },
        }

    cases = [
        ("all checks agree", mk(0.62), "pass"),
        ("exactly on threshold", mk(0.38), "pass"),
        ("inside review band", mk(0.33), "review"),
        ("just below floor", mk(0.27), "fail"),
        ("wrong id number", mk(0.62, num_ok=False), "fail"),
        ("id number unreadable", mk(0.62, num_ok=False, readable=False), "review"),
        ("wrong name", mk(0.62, name_ok=False), "review"),
    ]

    failures = 0
    for label, checks, expected in cases:
        got, reasons = core.decide(checks)
        good = got == expected
        failures += 0 if good else 1
        print(f"  {'ok ' if good else 'BAD'}  {label:22} -> {got:6} {reasons}")

    if failures:
        print(f"\n{failures} decision-policy expectation(s) failed")
        return 1
    print("\nall decision-policy expectations passed")

    # 7. name matching — regression for "padding a real first name with garbage"
    print("\n=== 7. name matching ===")
    card_tokens = ["LEONG SENG KHUAN"]
    name_cases = [
        ("Leong Seng Khuan", True),
        ("leong seng khuan", True),
        ("LEONG  SENG KHUAN", True),
        ("leong adfsafs", False),
        ("Leong SK", False),
        ("Rowan Sebastian Atkinson", False),
        ("", None),
    ]
    bad = 0
    for claimed, expect_match in name_cases:
        score = core.name_score(claimed, card_tokens)
        status = (
            "not_checked" if score is None
            else "match" if score >= core.NAME_THRESHOLD
            else "partial" if score >= core.NAME_PARTIAL
            else "mismatch"
        )
        ok = (
            status == "not_checked" if expect_match is None
            else (status == "match") == expect_match
        )
        bad += 0 if ok else 1
        print(f"  {'ok ' if ok else 'BAD'}  {claimed or '(empty)':24} score={score}  status={status}")

    if bad:
        print(f"\n{bad} name expectation(s) failed")
        return 1
    print("\nall name expectations passed")

    return 0


if __name__ == "__main__":
    sys.exit(main())
