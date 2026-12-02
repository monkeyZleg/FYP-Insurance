"""
eKYC AI service: reads the MyKad photo (EasyOCR) and matches its face with the
live selfie (DeepFace), with an anti-spoofing check on the selfie.

POST /verify  multipart: ic (MyKad front), selfie
  200 {"ocr": [lines], "face": {verified, distance, threshold, model}, "live": bool, "liveScore": float}
  200 {"ocr": [lines], "noFace": "ic" | "selfie"}
  400/401 {"error": ...}
"""
import faulthandler
import multiprocessing
import os
import time
from concurrent.futures import ProcessPoolExecutor

import cv2
import numpy as np
from dotenv import load_dotenv
from flask import Flask, request

import ocr_worker

load_dotenv()
TOKEN = os.getenv("DEEPFACE_AUTH_TOKEN")
DETECTOR = "retinaface"  # finds the small face printed on the card

app = Flask(__name__)
ocr_pool = None  # started in __main__ below
BLANK = np.full((300, 470, 3), 255, np.uint8)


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
    from deepface import DeepFace

    try:
        return DeepFace.extract_faces(img, detector_backend=DETECTOR, **kw)
    except ValueError:  # FaceNotDetected
        return []


@app.post("/verify")
def verify():
    from deepface import DeepFace

    if TOKEN and request.headers.get("Authorization") != f"Bearer {TOKEN}":
        return {"error": "Invalid or missing authentication token"}, 401
    try:
        ic, selfie = read_image("ic"), read_image("selfie")
    except ValueError as e:
        return {"error": str(e)}, 400

    started = time.time()
    faulthandler.dump_traceback_later(60)  # if a check hangs, print where
    step = lambda name: print(f"  {name}: {time.time() - started:.1f}s", flush=True)
    print(f"verify: request received (card {ic.shape[1]}x{ic.shape[0]}, selfie {selfie.shape[1]}x{selfie.shape[0]})", flush=True)
    # ~1000 px wide: small card photos OCR far better enlarged, big ones are slow on CPU.
    scale = 1000 / ic.shape[1]
    ic = cv2.resize(ic, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC if scale > 1 else cv2.INTER_AREA)
    ocr = ocr_pool.submit(ocr_worker.read, ic).result()
    step(f"OCR done {ocr}")

    if not faces(ic):
        faulthandler.cancel_dump_traceback_later()
        return {"ocr": ocr, "noFace": "ic"}
    # Anti-spoofing only on the selfie: the card's face is a printed photo by design.
    step("card face found")
    live = faces(selfie, anti_spoofing=True)
    step("selfie face + liveness done")
    if not live:
        faulthandler.cancel_dump_traceback_later()
        return {"ocr": ocr, "noFace": "selfie"}

    face = DeepFace.verify(ic, selfie, model_name="ArcFace", detector_backend=DETECTOR)
    faulthandler.cancel_dump_traceback_later()
    print(f"verify: {time.time() - started:.1f}s, match={face['verified']}, live={live[0]['is_real']}", flush=True)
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
    # OCR runs on PyTorch in its own process: on Windows, TensorFlow (DeepFace)
    # hangs once PyTorch has run in the same process. "spawn" as on Windows.
    print("Loading OCR...", flush=True)
    ocr_pool = ProcessPoolExecutor(1, mp_context=multiprocessing.get_context("spawn"), initializer=ocr_worker.load)
    ocr_pool.submit(ocr_worker.read, BLANK).result()

    from deepface import DeepFace

    print("Loading face models...", flush=True)
    DeepFace.build_model(task="face_detector", model_name=DETECTOR)
    DeepFace.build_model(task="facial_recognition", model_name="ArcFace")
    DeepFace.build_model(task="spoofing", model_name="Fasnet")
    DeepFace.extract_faces(BLANK, detector_backend=DETECTOR, enforce_detection=False)
    print("Models ready.", flush=True)
    # One request at a time on the main thread, the thread that loaded the models.
    app.run(port=int(os.getenv("PORT", "5005")), threaded=False)
