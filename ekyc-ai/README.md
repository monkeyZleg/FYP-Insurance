# eKYC AI service (EasyOCR + DeepFace)

`app.py` is a small Flask service the backend calls once per eKYC submission. It decides on
the spot; there is no admin review:

1. **OCR** ([EasyOCR](https://github.com/JaidedAI/EasyOCR)) reads the MyKad front photo. The
   backend checks the IC number on the card equals the one typed, and the name on the card
   matches the one typed (small OCR misreads are tolerated).
2. **Liveness** (DeepFace anti-spoofing) checks the selfie from the live camera is a real face,
   not a photo or a screen.
3. **Face match** ([DeepFace](https://github.com/serengil/deepface), RetinaFace + ArcFace)
   compares the face on the card with the selfie.

All pass: the submission is saved to Aiven PostgreSQL as `verified` and the policyholder can buy
and pay. Anything fails: the user sees every reason and **nothing is stored**.

## Run it

Python 3.10–3.12 recommended.

```powershell
cd ekyc-ai
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env     # then set DEEPFACE_AUTH_TOKEN (same value as in backend\.env)
python app.py
```

It listens on http://localhost:5005 (`{"status":"ok"}` at `/`). Set `DEEPFACE_URL=http://localhost:5005`
in `backend/.env`. The first check downloads the OCR, face and anti-spoofing models (~400 MB) and
takes about 30 seconds; later checks take a few seconds.

Quick check:

```powershell
curl.exe -H "Authorization: Bearer <token>" -F ic=@mykad.jpg -F selfie=@selfie.jpg http://localhost:5005/verify
```
