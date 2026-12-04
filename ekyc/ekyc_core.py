"""
Core eKYC checks — no web framework, so it can be tested from a script.

Three checks:
  1. id_number : OCR the MyKad number printed on the card, compare with what
                 the user typed (digits only).
  2. name      : OCR the holder's name on the card, fuzzy-compare with the
                 name the user typed. Soft check — it can force "review",
                 never a hard rejection.
  3. face      : detect + align the photo on the MyKad and the selfie, embed
                 both with ArcFace (w600k_mbf), compare cosine similarity.

Decision policy (see decide()):
  >= 0.38              -> same person
  0.28 .. 0.38         -> "looks alike, not enough to certify" -> review
  < 0.28               -> different people -> fail

Everything returns plain dicts so server.py can serialise them as-is.
"""

from __future__ import annotations

import difflib
import io
import re
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent
MODELS = ROOT / "models"

YUNET_PATH = MODELS / "face_detection_yunet_2023mar.onnx"
ARCFACE_PATH = MODELS / "w600k_mbf.onnx"

# Canonical 5-point template used by ArcFace-style 112x112 inputs.
ARCFACE_TEMPLATE = np.array(
    [
        [38.2946, 51.6963],
        [73.5318, 51.5014],
        [56.0252, 71.7366],
        [41.5493, 92.3655],
        [70.7299, 92.2041],
    ],
    dtype=np.float32,
)

DEFAULT_THRESHOLD = 0.38  # cosine similarity; >= means "same person"
REVIEW_FLOOR = 0.28       # below = different people; floor..threshold = needs a human
NAME_THRESHOLD = 0.8      # share of the claimed name's words that must appear on the card
NAME_PARTIAL = 0.4        # between partial and threshold -> the name only partly matches

# Words printed on a MyKad that are never part of the holder's name.
STOPWORDS = {
    "MALAYSIA", "KAD", "PENGENALAN", "MYKAD", "WARGANEGARA", "KHUNSA",
    "ISLAM", "LELAKI", "PEREMPUAN", "TANDATANGAN", "KETUA", "PENGARAH",
    "PENDAFTARAN", "NEGARA", "SABAH", "SARAWAK", "ATAS", "NAMA", "ASING",
}

_ID_12 = re.compile(r"^\d{12}$")
_ID_14 = re.compile(r"^\d{14}$")

# ---------------------------------------------------------------- lazy models
_ocr = None
_detector = None
_rec_session = None


def _ocr_engine():
    global _ocr
    if _ocr is None:
        from rapidocr_onnxruntime import RapidOCR

        _ocr = RapidOCR()
    return _ocr


def _face_detector():
    global _detector
    if _detector is None:
        if not YUNET_PATH.exists():
            raise FileNotFoundError(f"missing face detector model: {YUNET_PATH}")
        _detector = cv2.FaceDetectorYN.create(
            str(YUNET_PATH), "", (320, 320), 0.6, 0.3, 5000
        )
    return _detector


def _arcface():
    global _rec_session
    if _rec_session is None:
        if not ARCFACE_PATH.exists():
            raise FileNotFoundError(f"missing recognition model: {ARCFACE_PATH}")
        _rec_session = ort.InferenceSession(
            str(ARCFACE_PATH), providers=["CPUExecutionProvider"]
        )
    return _rec_session


# ---------------------------------------------------------------- image utils
def decode_image(data: bytes) -> np.ndarray:
    """Bytes -> BGR ndarray, honouring EXIF rotation (phone photos)."""
    img = Image.open(io.BytesIO(data))
    img = ImageOps.exif_transpose(img)
    if img.mode != "RGB":
        img = img.convert("RGB")
    rgb = np.asarray(img)
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


def blur_score(bgr: np.ndarray) -> float:
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def brightness(bgr: np.ndarray) -> float:
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    return float(gray.mean())


# ---------------------------------------------------------------- OCR
def read_card_text(bgr: np.ndarray) -> dict:
    """
    OCR the card once and return both every text token and the numeric
    candidates a MyKad number could be.

    RapidOCR gives tokens with boxes; a card number may arrive as one token
    ("550106-12-5821") or split across neighbours on the same line, so tokens
    are also merged per line before matching 12/14-digit patterns.
    """
    engine = _ocr_engine()
    result, _elapse = engine(bgr)

    all_texts: list[str] = []
    numeric = []
    if result:
        for box, text, score in result:
            all_texts.append(text)
            digits = re.sub(r"\D", "", text)
            if digits:
                ys = [p[1] for p in box]
                numeric.append(
                    {
                        "text": text,
                        "digits": digits,
                        "score": float(score),
                        "y": float(sum(ys) / len(ys)),
                        "x": float(min(p[0] for p in box)),
                    }
                )

    candidates = []

    # 1) single token already carrying the full number
    for t in numeric:
        if _ID_12.match(t["digits"]) or _ID_14.match(t["digits"]):
            candidates.append(
                {"digits": t["digits"], "source": "token", "score": t["score"]}
            )

    # 2) tokens merged per line (same y band), left to right
    numeric.sort(key=lambda t: (round(t["y"] / 12), t["x"]))
    line, last_y = [], None
    lines = []
    for t in numeric:
        if last_y is None or abs(t["y"] - last_y) <= 12:
            line.append(t)
        else:
            lines.append(line)
            line = [t]
        last_y = t["y"]
    if line:
        lines.append(line)

    for ln in lines:
        merged = "".join(t["digits"] for t in ln)
        if _ID_12.match(merged) or _ID_14.match(merged):
            candidates.append(
                {
                    "digits": merged,
                    "source": "line",
                    "score": min(t["score"] for t in ln),
                }
            )

    # de-duplicate, best score first
    seen, uniq = set(), []
    for c in sorted(candidates, key=lambda c: -c["score"]):
        if c["digits"] not in seen:
            seen.add(c["digits"])
            uniq.append(c["digits"])

    return {
        "all_texts": all_texts,
        "candidates": uniq,
        "readable": bool(uniq),
    }


def digits(value: str) -> str:
    return re.sub(r"\D", "", value or "")


# ---------------------------------------------------------------- name on card
def normalize_name(value: str) -> list[str]:
    return re.findall(r"[A-Za-z]{2,}", (value or "").upper())


def extract_card_name(tokens: list[str]) -> str:
    """Best-effort: alphabetic words on the card that are not fixed print."""
    words: list[str] = []
    for token in tokens:
        for word in re.findall(r"[A-Za-z]{3,}", token.upper()):
            if word not in STOPWORDS:
                words.append(word)
    return " ".join(words)


def name_score(claimed: str, card_tokens: list[str]) -> float | None:
    """
    Share of the claimed name's words that can be found on the card, 0..1.

    A word counts as found when either:
      * it appears *inside* one of the card's OCR tokens (handles a name that
        OCR glued together, e.g. "ROWANSEBASTIAN" -> ROWAN + SEBASTIAN), or
      * it fuzzy-matches one of the card's words (handles OCR slips).

    Word-by-word on purpose: a whole-string containment check would score
    "leong adfsafs" against "LEONG SENG KHUAN" as a perfect match, because the
    short name is a substring of the long one. Padding a real first name with
    garbage must not verify.
    """
    claimed_words = normalize_name(claimed)
    if not claimed_words:
        return None

    card_words = extract_card_name(card_tokens).split()
    if not card_words:
        return 0.0

    token_blobs = ["".join(re.findall(r"[A-Za-z]", t.upper())) for t in card_tokens]

    hits = 0
    for word in claimed_words:
        found = False
        if len(word) >= 4:
            found = any(word in blob for blob in token_blobs)
        if not found:
            best = max(
                difflib.SequenceMatcher(None, word, other).ratio()
                for other in card_words
            )
            found = best >= 0.85
        if found:
            hits += 1

    return hits / len(claimed_words)


# ---------------------------------------------------------------- faces
class Face:
    __slots__ = ("box", "score", "landmarks")

    def __init__(self, raw):
        self.box = tuple(float(v) for v in raw[0:4])  # x, y, w, h
        self.score = float(raw[14])
        self.landmarks = np.array(
            [[raw[4 + i * 2], raw[5 + i * 2]] for i in range(5)], dtype=np.float32
        )

    @property
    def area(self) -> float:
        return self.box[2] * self.box[3]


def detect_faces(bgr: np.ndarray) -> list[Face]:
    det = _face_detector()
    h, w = bgr.shape[:2]
    det.setInputSize((w, h))
    _ok, faces = det.detect(bgr)
    if faces is None:
        return []
    return [Face(f) for f in faces if float(f[14]) >= 0.6]


def align(bgr: np.ndarray, face: Face, size: int = 112) -> np.ndarray:
    m, _ = cv2.estimateAffinePartial2D(
        face.landmarks, ARCFACE_TEMPLATE, method=cv2.LMEDS
    )
    if m is None:
        raise ValueError("could not align face")
    return cv2.warpAffine(bgr, m, (size, size), borderValue=0.0)


def embed(aligned_bgr: np.ndarray) -> np.ndarray:
    sess = _arcface()
    blob = cv2.dnn.blobFromImage(
        aligned_bgr, 1.0 / 127.5, (112, 112), (127.5, 127.5, 127.5), swapRB=True
    )
    out = sess.run(None, {sess.get_inputs()[0].name: blob})[0].ravel()
    return out / (np.linalg.norm(out) + 1e-9)


def cosine(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.clip(np.dot(a, b), -1.0, 1.0))


# ---------------------------------------------------------------- decision
def decide(checks: dict) -> tuple[str, list[str]]:
    """
    pass  : every check ran and agreed
    fail  : a check produced negative evidence
    review: something could not be established, or the face sits in the
            "looks alike but not enough to certify" band -> a human decides
    """
    reasons: list[str] = []

    idc = checks["id_number"]
    if not idc["match"]:
        reasons.append(
            "id_number_unreadable" if not idc["readable"] else "id_number_mismatch"
        )

    face = checks["face"]
    if face["selfie_faces"] == 0:
        reasons.append("no_face_in_selfie")
    if face["card_faces"] == 0:
        reasons.append("no_face_on_card")

    sim = face["similarity"]
    if sim is not None:
        if sim < REVIEW_FLOOR:
            reasons.append("face_mismatch")
        elif sim < DEFAULT_THRESHOLD:
            reasons.append("face_low_confidence")

    name = checks["name"]
    if name.get("status") == "mismatch":
        reasons.append("name_mismatch")
    elif name.get("status") == "partial":
        reasons.append("name_partial")

    hard_fail = {"id_number_mismatch", "face_mismatch"}
    if any(reason in hard_fail for reason in reasons):
        return "fail", reasons
    if reasons:
        return "review", reasons
    return "pass", reasons


# ---------------------------------------------------------------- the check
def verify(
    selfie_bgr: np.ndarray,
    front_bgr: np.ndarray,
    claimed_number: str,
    back_bgr: np.ndarray | None = None,
    name: str = "",
) -> dict:
    claimed = digits(claimed_number)

    # ---- 1. ID number ----
    front_ocr = read_card_text(front_bgr)
    back_ocr = read_card_text(back_bgr) if back_bgr is not None else None

    pool = list(front_ocr["candidates"])
    if back_ocr:
        pool += back_ocr["candidates"]

    matched_number = None
    for d in pool:
        if d == claimed or (len(d) == 14 and d[:12] == claimed):
            matched_number = d
            break

    # ---- 2. name on card (soft) ----
    name_tokens = list(front_ocr["all_texts"])
    if back_ocr:
        name_tokens += back_ocr["all_texts"]
    nscore = name_score(name, name_tokens)
    if nscore is None:
        name_status = "not_checked"
    elif nscore >= NAME_THRESHOLD:
        name_status = "match"
    elif nscore >= NAME_PARTIAL:
        name_status = "partial"
    else:
        name_status = "mismatch"

    name_block = {
        "claimed": (name or "").strip(),
        "score": None if nscore is None else round(nscore, 3),
        "match": None if nscore is None else name_status == "match",
        "status": name_status,
        "on_card": extract_card_name(name_tokens)[:120],
        "checked": nscore is not None,
    }

    # ---- 3. faces ----
    selfie_faces = detect_faces(selfie_bgr)
    card_faces = detect_faces(front_bgr)

    face_block = {
        "selfie_faces": len(selfie_faces),
        "card_faces": len(card_faces),
        "similarity": None,
        "threshold": DEFAULT_THRESHOLD,
        "review_floor": REVIEW_FLOOR,
        "match": False,
    }

    if selfie_faces and card_faces:
        s_face = max(selfie_faces, key=lambda f: f.area)
        c_face = max(card_faces, key=lambda f: f.area)
        sim = cosine(embed(align(selfie_bgr, s_face)), embed(align(front_bgr, c_face)))
        face_block["similarity"] = round(sim, 4)
        face_block["match"] = sim >= DEFAULT_THRESHOLD

    checks = {
        "id_number": {
            "claimed": claimed,
            "on_card": matched_number,
            "match": matched_number is not None,
            "readable": front_ocr["readable"],
            "candidates": pool,
            "ocr_tokens": front_ocr["all_texts"],
        },
        "name": name_block,
        "face": face_block,
        "quality": {
            "selfie_blur": round(blur_score(selfie_bgr), 1),
            "selfie_brightness": round(brightness(selfie_bgr), 1),
            "card_blur": round(blur_score(front_bgr), 1),
        },
    }

    decision, reasons = decide(checks)
    return {
        "decision": decision,
        "reasons": reasons,
        "checks": checks,
        "threshold": DEFAULT_THRESHOLD,
        "review_floor": REVIEW_FLOOR,
    }
