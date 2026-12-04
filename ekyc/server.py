"""
eKYC verification service.

    python server.py            -> http://127.0.0.1:8000   (UI + API on one origin)

Endpoints
    GET  /health   models present?
    POST /verify   multipart: selfie, ic_front, ic_back?, mykad_number, name
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

import ekyc_core as core

ROOT = Path(__file__).resolve().parent

app = FastAPI(title="eKYC verify", version="1.0.0")

# The UI may be opened from file:// (origin "null") or another local port.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "detector": core.YUNET_PATH.exists(),
        "recognition": core.ARCFACE_PATH.exists(),
        "threshold": core.DEFAULT_THRESHOLD,
        "review_floor": core.REVIEW_FLOOR,
        "name_threshold": core.NAME_THRESHOLD,
    }


@app.post("/verify")
async def verify(
    selfie: UploadFile | None = File(None),
    ic_front: UploadFile | None = File(None),
    ic_back: UploadFile | None = File(None),
    mykad_number: str = Form(""),
    name: str = Form(""),
) -> dict:
    if ic_front is None:
        raise HTTPException(400, "ic_front is required")
    if selfie is None:
        raise HTTPException(400, "selfie is required")

    try:
        front_bgr = core.decode_image(await ic_front.read())
        selfie_bgr = core.decode_image(await selfie.read())
    except Exception as exc:  # noqa: BLE001 - surface a clean 400
        raise HTTPException(400, f"could not decode an uploaded image: {exc}") from exc

    back_bgr = None
    if ic_back is not None:
        try:
            back_bgr = core.decode_image(await ic_back.read())
        except Exception:  # back is optional; a bad one must not block verification
            back_bgr = None

    try:
        result = core.verify(
            selfie_bgr=selfie_bgr,
            front_bgr=front_bgr,
            claimed_number=mykad_number,
            back_bgr=back_bgr,
            name=name,
        )
    except FileNotFoundError as exc:
        raise HTTPException(503, str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f"verification failed: {exc}") from exc

    result["input"] = {"name": name.strip(), "mykad_number": core.digits(mykad_number)}

    # one-line audit trail
    c = result["checks"]
    print(
        json.dumps(
            {
                "decision": result["decision"],
                "reasons": result["reasons"],
                "claimed": c["id_number"]["claimed"],
                "on_card": c["id_number"]["on_card"],
                "similarity": c["face"]["similarity"],
                "name_score": c["name"]["score"],
            }
        ),
        file=sys.stderr,
        flush=True,
    )
    return result


# Serve the prototype UI from the same origin (so the camera works on localhost).
app.mount("/", StaticFiles(directory=str(ROOT), html=True), name="static")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000, log_level="warning")
