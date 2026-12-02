# eKYC AI face match (DeepFace)

The backend sends the MyKad front photo and the selfie to [DeepFace](https://github.com/serengil/deepface)
(open-source Python face recognition, MIT licence), which runs as its own small REST API.
DeepFace finds the face in each photo (RetinaFace), turns each into an ArcFace embedding and
compares them (cosine distance, threshold 0.68).

| Result | eKYC status |
|---|---|
| Same person and the IC name matches the account | `verified` — the policyholder can buy and pay |
| Different person | `rejected` — they can resubmit |
| No face found in a photo | submission refused, nothing stored |
| Name mismatch, or this service is down | `pending` — an admin decides |

The images themselves are stored in Aiven PostgreSQL (`ekyc_submissions`) together with
their SHA-256 hashes and the face-match result (`checks.faceMatch`). Nothing about the
person goes on-chain.

## Run it

Python 3.10–3.13.

```bash
cd ekyc-ai
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env    # then set DEEPFACE_AUTH_TOKEN (same value as in backend/.env)
flask --app "deepface.api.src.app:create_app()" run --port 5005
```

The first start downloads the ArcFace and RetinaFace weights (~250 MB) to `~/.deepface`.
Set `DEEPFACE_URL=http://localhost:5005` in `backend/.env`.

Quick check (two photos of the same person should give `"verified": true`):

```bash
curl -H "Authorization: Bearer <token>" -F img1=@ic.jpg -F img2=@selfie.jpg -F model_name=ArcFace -F detector_backend=retinaface http://localhost:5005/verify
```
