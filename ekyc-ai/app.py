"""
eKYC AI service: reads the MyKad photo (EasyOCR) and matches its face with the
live selfie (DeepFace), with an anti-spoofing check on the selfie.

POST /verify  multipart: ic (MyKad front), selfie
  200 {"ocr": [lines], "face": {verified, distance, threshold, model}, "live": bool, "liveScore": float}
  200 {"ocr": [lines], "noFace": "ic" | "selfie"}
  400/401 {"error": ...}
"""
import os

import cv2
import easyocr
import numpy as np
from deepface import DeepFace
from dotenv import load_dotenv
from flask import Flask, request

load_dotenv()
TOKEN = os.getenv("DEEPFACE_AUTH_TOKEN")
DETECTOR = "retinaface"  # finds the small face printed on the card

app = Flask(__name__)
reader = easyocr.Reader(["en"], gpu=False, verbose=False)


def read_image(name):
    f = request.files.get(name)
    if not f:
        raise ValueError(f"{name} is required")
    img = cv2.imdecode(np.frombuffer(f.read(), np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError(f"{name} is not a readable image")
    return img


def faces(img, **kw):
    """Faces DeepFace finds in img, or [] when there are none."""
    try:
        return DeepFace.extract_faces(img, detector_backend=DETECTOR, **kw)
    except ValueError:  # FaceNotDetected
        return []


@app.post("/verify")
def verify():
    if TOKEN and request.headers.get("Authorization") != f"Bearer {TOKEN}":
        return {"error": "Invalid or missing authentication token"}, 401
    try:
        ic, selfie = read_image("ic"), read_image("selfie")
    except ValueError as e:
        return {"error": str(e)}, 400

    # Phone photos of a card are small; OCR reads them far better at ~1000 px wide.
    scale = max(1.0, 1000 / ic.shape[1])
    ocr = reader.readtext(cv2.resize(ic, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC), detail=0)

    if not faces(ic):
        return {"ocr": ocr, "noFace": "ic"}
    # Anti-spoofing only on the selfie: the card's face is a printed photo by design.
    live = faces(selfie, anti_spoofing=True)
    if not live:
        return {"ocr": ocr, "noFace": "selfie"}

    face = DeepFace.verify(ic, selfie, model_name="ArcFace", detector_backend=DETECTOR)
    return {
        "ocr": ocr,
        "face": {k: face[k] for k in ("verified", "distance", "threshold", "model")},
        "live": bool(live[0]["is_real"]),
        "liveScore": float(live[0]["antispoof_score"]),
    }


@app.get("/")
def health():
    return {"status": "ok"}


if __name__ == "__main__":
    app.run(port=int(os.getenv("PORT", "5005")))
