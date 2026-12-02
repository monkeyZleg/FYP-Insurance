"""EasyOCR (PyTorch) for the MyKad photo. Runs in its own process: see app.py."""
reader = None


def load():
    global reader
    import easyocr

    reader = easyocr.Reader(["en"], gpu=False, verbose=False)


def read(img):
    return reader.readtext(img, detail=0)
