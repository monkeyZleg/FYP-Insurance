/* ==========================================================================
   eKYC prototype — state machine
   form → scan → verifying → verified | failed
   ========================================================================== */
(() => {
  "use strict";

  /* ---------- helpers ---------- */
  const $  = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // Where the verification service lives. server.py serves the UI *and* the API
  // on :8000, so same-origin works there; otherwise fall back to the fixed port.
  const API_BASE = location.port === "8000" ? "" : "http://127.0.0.1:8000";

  function dataURLtoBlob(dataURL) {
    const [head, b64] = dataURL.split(",");
    const mime = (head.match(/:(.*?);/) || [, "image/jpeg"])[1];
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  /* ---------- element refs ---------- */
  const views = {
    form:      $("#view-form"),
    verifying: $("#view-verifying"),
    verified:  $("#view-verified"),
  };

  const form        = $("#ekyc-form");
  const nameInput   = $("#fullname");
  const mykadInput  = $("#mykad");
  const nameError   = $("#fullname-error");
  const mykadError  = $("#mykad-error");
  const nextBtn     = $("#btn-next");

  const scanModal   = $("#modal-scan");
  const failModal   = $("#modal-failed");
  const cameraEl    = $("#camera");
  const videoEl     = $("#cam");
  const camStatus   = $("#cam-status span");
  const countdown   = $("#countdown");
  const countdownNo = $("#countdown-num");
  const scanBtn     = $("#btn-scan");
  const toastEl     = $("#toast");

  const state = {
    name: "",
    mykad: "",
    selfieData: null,   // data URL of the captured frame or the picked photo
    frontFile: null,
    backFile: null,
    lastResult: null,
    busy: false,
    runId: 0,
  };

  /* ======================================================================
     views
     ====================================================================== */
  function showView(name) {
    Object.entries(views).forEach(([key, el]) => {
      el.hidden = key !== name;
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ======================================================================
     MyKad input: auto-format 000000-00-0000
     ====================================================================== */
  function digitsOf(value) {
    return value.replace(/\D/g, "").slice(0, 12);
  }

  function formatMyKad(value) {
    const d = digitsOf(value);
    if (d.length <= 6) return d;
    if (d.length <= 8) return `${d.slice(0, 6)}-${d.slice(6)}`;
    return `${d.slice(0, 6)}-${d.slice(6, 8)}-${d.slice(8)}`;
  }

  function parseDob(mykad) {
    const d = digitsOf(mykad);
    if (d.length !== 12) return null;
    const yy = Number(d.slice(0, 2));
    const mm = Number(d.slice(2, 4));
    const dd = Number(d.slice(4, 6));

    const currentYY = new Date().getFullYear() % 100;
    const year = yy <= currentYY ? 2000 + yy : 1900 + yy;

    const dob = new Date(year, mm - 1, dd);
    const valid =
      dob.getFullYear() === year &&
      dob.getMonth() === mm - 1 &&
      dob.getDate() === dd;

    return valid ? dob : null;
  }

  function ageFrom(dob) {
    const now = new Date();
    let age = now.getFullYear() - dob.getFullYear();
    const beforeBirthday =
      now.getMonth() < dob.getMonth() ||
      (now.getMonth() === dob.getMonth() && now.getDate() < dob.getDate());
    if (beforeBirthday) age -= 1;
    return age;
  }

  function maskMyKad(mykad) {
    const d = digitsOf(mykad);
    if (d.length !== 12) return "—";
    return `${d.slice(0, 6)}-**-**${d.slice(8, 12)}`;
  }

  mykadInput.addEventListener("input", (e) => {
    const pos = e.target.selectionStart;
    const before = e.target.value.length;
    e.target.value = formatMyKad(e.target.value);
    const after = e.target.value.length;
    if (pos !== null) {
      e.target.setSelectionRange(pos + (after - before), pos + (after - before));
    }
    clearError(mykadInput);
  });

  nameInput.addEventListener("input", () => clearError(nameInput));

  function setError(input, msg) {
    const field = input.closest(".field");
    const box = field.querySelector(".field-error");
    field.classList.add("has-error");
    box.textContent = msg;
    box.hidden = false;
  }

  function clearError(input) {
    const field = input.closest(".field");
    const box = field.querySelector(".field-error");
    field.classList.remove("has-error");
    box.hidden = true;
  }

  /* ======================================================================
     uploads
     ====================================================================== */
  const MAX_BYTES = 8 * 1024 * 1024;

  function showSlotPreview(slot, dataURL, fileName) {
    $(".upload__thumb", slot).src = dataURL;
    $(".upload__name", slot).textContent = fileName;
    $(".upload__body", slot).hidden = true;
    $(".upload__preview", slot).hidden = false;
  }

  function bindSlot(slot) {
    const input    = $(".upload__input", slot);
    const body     = $(".upload__body", slot);
    const preview  = $(".upload__preview", slot);
    const thumb    = $(".upload__thumb", slot);
    const nameEl   = $(".upload__name", slot);
    const remove   = $(".upload__remove", slot);

    function accept(file) {
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        toast("That file is not an image.");
        return;
      }
      if (file.size > MAX_BYTES) {
        toast("Image is over 8 MB. Please pick a smaller one.");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        showSlotPreview(slot, reader.result, file.name);
        if (slot.dataset.slot === "front") state.frontFile = file;
        else state.backFile = file;
        slot.classList.remove("is-flash");
      };
      reader.readAsDataURL(file);
    }

    input.addEventListener("change", () => accept(input.files[0]));

    ["dragenter", "dragover"].forEach((evt) =>
      slot.addEventListener(evt, (e) => {
        e.preventDefault();
        slot.classList.add("is-dragover");
      })
    );
    ["dragleave", "drop"].forEach((evt) =>
      slot.addEventListener(evt, (e) => {
        e.preventDefault();
        slot.classList.remove("is-dragover");
      })
    );
    slot.addEventListener("drop", (e) => accept(e.dataTransfer.files[0]));

    remove.addEventListener("click", () => {
      input.value = "";
      thumb.removeAttribute("src");
      preview.hidden = true;
      body.hidden = false;
      if (slot.dataset.slot === "front") state.frontFile = null;
      else state.backFile = null;
    });
  }

  $$(".upload").forEach(bindSlot);

  /* ======================================================================
     validation + submit
     ====================================================================== */
  function validate() {
    let ok = true;

    if (nameInput.value.trim().length < 2) {
      setError(nameInput, "Enter your full name exactly as printed on your MyKad.");
      ok = false;
    } else {
      clearError(nameInput);
    }

    const raw = digitsOf(mykadInput.value);
    if (raw.length !== 12) {
      setError(mykadInput, "A MyKad number has 12 digits, for example 990101-14-5678.");
      ok = false;
    } else {
      const dob = parseDob(raw);
      if (!dob) {
        setError(mykadInput, "Those digits are not a valid date of birth.");
        ok = false;
      } else if (ageFrom(dob) < 18) {
        setError(mykadInput, "You must be 18 years or older to verify your identity.");
        ok = false;
      } else {
        clearError(mykadInput);
      }
    }

    if (!state.frontFile) {
      toast("Upload the front of your MyKad to continue.");
      const front = $('.upload[data-slot="front"]');
      front.classList.add("is-flash");
      front.scrollIntoView({ behavior: "smooth", block: "center" });
      ok = false;
    }

    return ok;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.busy) return;
    if (!validate()) return;

    state.name  = nameInput.value.trim();
    state.mykad = digitsOf(mykadInput.value);
    openScan();
  });

  /* ======================================================================
     camera
     ====================================================================== */
  let stream = null;

  async function openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      cameraFallback("Camera not available in this browser");
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});
      cameraEl.classList.add("is-live");
      camStatus.textContent = "Camera active";
    } catch (err) {
      const denied = err && (err.name === "NotAllowedError" || err.name === "SecurityError");
      cameraFallback(denied ? "Camera permission denied" : "Camera unavailable");
    }
  }

  function cameraFallback(reason) {
    cameraEl.classList.remove("is-live");
    camStatus.textContent = reason;
    const dot = $("#cam-status .dot");
    if (dot) {
      dot.style.background = "#fbbf24";
      dot.style.boxShadow = "0 0 0 3px rgba(251, 191, 36, .18)";
    }
    $("#cam-hint span").textContent = "Demo mode · simulated capture";
  }

  function stopCamera() {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    videoEl.srcObject = null;
    cameraEl.classList.remove("is-live");
  }

  function captureFrame() {
    if (!videoEl.videoWidth) return null;
    const canvas = document.createElement("canvas");
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    const ctx = canvas.getContext("2d");
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(videoEl, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.85);
  }

  /* ======================================================================
     modal plumbing
     ====================================================================== */
  function openOverlay(el) {
    el.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeOverlay(el) {
    el.hidden = true;
    if (!scanModal.hidden || !failModal.hidden) return;
    document.body.style.overflow = "";
  }

  const stillEl    = $("#cam-still");
  const selfieFile = $("#selfie-file");

  function openScan() {
    state.selfieData = null;
    stillEl.hidden = true;
    stillEl.removeAttribute("src");
    countdown.hidden = true;
    openOverlay(scanModal);
    openCamera();
    const dialog = $(".dialog", scanModal);
    dialog.setAttribute("tabindex", "-1");
    setTimeout(() => dialog.focus({ preventScroll: true }), 60);
  }

  // Fallback for machines without a webcam (or a blocked one): pick a photo.
  $("#btn-selfie-file").addEventListener("click", () => selfieFile.click());

  selfieFile.addEventListener("change", () => {
    const file = selfieFile.files[0];
    selfieFile.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast("That file is not an image."); return; }
    if (file.size > MAX_BYTES) { toast("Image is over 8 MB. Please pick a smaller one."); return; }

    const reader = new FileReader();
    reader.onload = () => {
      state.selfieData = reader.result;
      stopCamera();
      stillEl.src = reader.result;
      stillEl.hidden = false;
      cameraEl.classList.remove("is-live");
      camStatus.textContent = "Photo selected";
      $("#cam-hint span").textContent = "Ready to verify";
    };
    reader.readAsDataURL(file);
  });

  function closeScan() {
    stopCamera();
    closeOverlay(scanModal);
  }

  function closeFail() {
    closeOverlay(failModal);
  }

  $$("[data-close]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const overlay = btn.closest(".overlay");
      if (overlay === scanModal) closeScan();
      else if (overlay === failModal) closeFail();
    })
  );

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (state.busy) return;            // never interrupt a running capture / check
    if (!scanModal.hidden) closeScan();
    else if (!failModal.hidden) closeFail();
  });

  /* ======================================================================
     scan → verifying
     ====================================================================== */
  scanBtn.addEventListener("click", async () => {
    if (state.busy) return;
    state.busy = true;
    scanBtn.disabled = true;

    // A photo picked from disk is used as-is; a live camera gets a 3-2-1 lead-in.
    if (!state.selfieData) {
      countdown.hidden = false;
      for (let n = 3; n >= 1; n--) {
        countdownNo.textContent = n;
        await wait(620);
      }
      countdown.hidden = true;
      state.selfieData = captureFrame();
    }

    const captured = state.selfieData;
    closeScan();

    state.busy = false;
    scanBtn.disabled = false;

    if (!captured) {
      toast("No photo was captured. Allow the camera, or use “Use a photo”.");
      return;
    }

    runVerification().catch((err) => {
      console.error(err);
      state.busy = false;
      showServiceError(err);
    });
  });

  /* ---------- checklist ---------- */
  const steps = {
    doc:   $("#checklist .ck[data-step='doc']"),
    name:  $("#checklist .ck[data-step='name']"),
    live:  $("#checklist .ck[data-step='live']"),
    match: $("#checklist .ck[data-step='match']"),
  };

  function resetSteps() {
    Object.values(steps).forEach((li) => {
      li.classList.remove("is-active", "is-done", "is-fail", "is-skip", "is-review");
      $(".ck__status", li).textContent = "Waiting";
    });
  }

  function setStep(key, status) {
    const li = steps[key];
    li.classList.remove("is-active", "is-done", "is-fail", "is-skip", "is-review");
    const label = $(".ck__status", li);
    if (status === "active") {
      li.classList.add("is-active");
      label.textContent = "In progress";
    } else if (status === "done") {
      li.classList.add("is-done");
      label.textContent = "Complete";
    } else if (status === "fail") {
      li.classList.add("is-fail");
      label.textContent = "Failed";
    } else if (status === "review") {
      li.classList.add("is-review");
      label.textContent = "Needs review";
    } else if (status === "skip") {
      li.classList.add("is-skip");
      label.textContent = "Not enforced";
    } else if (status === "na") {
      label.textContent = "Not provided";
    } else {
      label.textContent = "Waiting";
    }
  }

  async function callVerify() {
    const fd = new FormData();
    fd.append("mykad_number", state.mykad);
    fd.append("name", state.name);
    fd.append("ic_front", state.frontFile);
    if (state.backFile) fd.append("ic_back", state.backFile);
    fd.append("selfie", dataURLtoBlob(state.selfieData), "selfie.jpg");
    const res = await fetch(`${API_BASE}/verify`, { method: "POST", body: fd });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} — ${text.slice(0, 240)}`);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error("the service returned a non-JSON response");
    }
  }

  // One-click run with the bundled sample images (they are deliberately a
  // mismatch, so the pipeline demonstrates a rejection end to end).
  async function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  async function runSampleDemo() {
    try {
      const load = async (path) => {
        const res = await fetch(path);
        if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
        return res.blob();
      };

      const frontBlob = await load("samples/ic_front.jpg");
      const selfieBlob = await load("samples/selfie.png");

      state.name = nameInput.value.trim() || "Leong SK";
      state.mykad = digitsOf(mykadInput.value) || "990101145678";
      state.frontFile = new File([frontBlob], "ic_front.jpg", { type: "image/jpeg" });
      state.selfieData = await blobToDataURL(selfieBlob);

      showSlotPreview(
        $('.upload[data-slot="front"]'),
        await blobToDataURL(frontBlob),
        "ic_front.jpg"
      );

      runVerification();
    } catch (err) {
      console.error(err);
      toast("Sample images not available — open this page through server.py.");
    }
  }

  async function runVerification() {
    const runId = ++state.runId;
    state.busy = true;
    resetSteps();
    showView("verifying");
    setStep("doc", "active");

    let out;
    try {
      out = await callVerify();
    } catch (err) {
      state.busy = false;
      showServiceError(err);
      return;
    }
    if (runId !== state.runId) return;

    const idc  = out.checks.id_number;
    const nm   = out.checks.name;
    const face = out.checks.face;
    const floor = out.review_floor != null ? out.review_floor : 0.28;

    // reveal the real results in reading order
    setStep("doc", idc.match ? "done" : "fail");
    await wait(240);
    if (runId !== state.runId) return;

    const nameState =
      !nm.checked ? "na"
        : nm.status === "match" ? "done"
        : nm.status === "partial" ? "review"
        : "fail";
    setStep("name", nameState);
    await wait(240);
    if (runId !== state.runId) return;

    // liveness is deliberately not implemented — say so instead of faking a tick
    setStep("live", "skip");
    await wait(240);
    if (runId !== state.runId) return;

    const faceState =
      face.similarity == null ? "fail"
        : face.match ? "done"
        : face.similarity >= floor ? "review"
        : "fail";
    setStep("match", faceState);
    await wait(620);
    if (runId !== state.runId) return;

    state.busy = false;
    state.lastResult = out;

    if (out.decision === "pass") showVerified(out);
    else if (out.decision === "review") showReview(out);
    else showFailed(out);
  }

  /* ======================================================================
     results
     ====================================================================== */
  function prettyDate(date) {
    return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  }

  function scoreLine(out) {
    if (!out || !out.checks) return "";
    const bits = [];
    const idc  = out.checks.id_number;
    const face = out.checks.face;
    if (idc) bits.push(`id match ${idc.match ? "yes" : "no"}`);
    if (out.checks.name && out.checks.name.score != null) {
      bits.push(`name ${out.checks.name.score.toFixed(3)}`);
    }
    if (face && face.similarity != null) {
      bits.push(`similarity ${face.similarity.toFixed(3)} (threshold ${face.threshold})`);
    }
    return bits.join(" · ");
  }

  function showVerified(out) {
    $("#sum-name").textContent  = state.name || nameInput.value.trim();
    $("#sum-mykad").textContent = maskMyKad(state.mykad || digitsOf(mykadInput.value));
    $("#sum-date").textContent  = prettyDate(new Date());

    const note = $("#verify-note");
    if (note) {
      const line = scoreLine(out);
      note.textContent = line ? `${line} · liveness not enforced` : "";
    }
    showView("verified");
  }

  const TIPS = {
    number: [
      "Type the 12 digits exactly as printed on the card",
      "Make sure you uploaded the front, not the back",
      "Avoid glare — the number must stay legible",
    ],
    face: [
      "Keep your face centered inside the camera outline",
      "Face a bright light source with no hard shadows",
      "Remove glasses, hats, or anything covering your face",
    ],
    card: [
      "Place the card on a flat, dark surface",
      "All four corners must be inside the frame",
      "Avoid reflections from lamps or windows",
    ],
    name: [
      "Type your name exactly as printed on the card",
      "Include every name, in the same order",
      "Do not use nicknames or initials only",
    ],
  };

  function setTips(kinds) {
    const ul = $("#fail-tips");
    if (!ul) return;

    const wanted = Array.isArray(kinds) ? kinds : [kinds];
    const lines = [];
    wanted.forEach((kind) => {
      (TIPS[kind] || []).forEach((text) => {
        if (!lines.includes(text)) lines.push(text);
      });
    });

    ul.innerHTML = "";
    (lines.length ? lines : TIPS.face).slice(0, 4).forEach((text) => {
      const li = document.createElement("li");
      const dot = document.createElement("span");
      dot.className = "tips__dot";
      dot.setAttribute("aria-hidden", "true");
      li.append(dot, document.createTextNode(text));
      ul.append(li);
    });
  }

  function setFailAction(mode, label) {
    const btn = $("#btn-retry");
    btn.textContent = label;
    btn.dataset.mode = mode;
  }

  const HARD_REASONS = new Set([
    "id_number_mismatch", "face_mismatch", "no_face_in_selfie", "no_face_on_card",
  ]);

  const REASON_SUB = {
    id_number_mismatch:  "The MyKad number you typed does not match the card.",
    id_number_unreadable:"We couldn’t read the MyKad number.",
    face_mismatch:       "Your face does not match the portrait on your MyKad.",
    face_low_confidence: "Your face looks similar, but not close enough to verify automatically.",
    name_mismatch:       "The name you typed does not match the card.",
    name_partial:        "The name you typed only partly matches the card.",
    no_face_in_selfie:   "We couldn’t find a face in your photo.",
    no_face_on_card:     "We couldn’t detect a portrait on the MyKad photo.",
  };

  const REASON_LEAD = {
    id_number_mismatch:  "We read a different number from your MyKad photo. Type the 12 digits exactly as printed, and check you uploaded the correct card.",
    id_number_unreadable:"The number on the card was not legible. Retake the photo in good light, avoid glare, and keep the card flat.",
    face_mismatch:       "The similarity is below the rejection floor, so this is treated as a different person.",
    face_low_confidence: "The score sits in the review band, which is normal for an older or reprinted card photo — a human can confirm it.",
    name_mismatch:       "Check the spelling and the order of the names exactly as printed on your MyKad.",
    name_partial:        "Some words printed on your MyKad were not found in what you typed. Enter the full name exactly as printed, in the same order.",
    no_face_in_selfie:   "Retake the photo with your whole face visible, facing the camera, in even lighting.",
    no_face_on_card:     "Re-upload the front of the card with all four corners visible and no glare over the photo.",
  };

  function fmt(value) {
    return value == null ? "—" : Number(value).toFixed(3);
  }

  function reasonText(out, reason) {
    const idc  = out.checks ? out.checks.id_number : null;
    const nm   = out.checks ? out.checks.name : null;
    const face = out.checks ? out.checks.face : null;
    const floor = out.review_floor != null ? out.review_floor : 0.28;

    switch (reason) {
      case "id_number_mismatch": {
        const onCard = idc.on_card || (idc.candidates && idc.candidates[0]) || "unreadable";
        return `MyKad number: you typed ${idc.claimed}, the card reads ${onCard}`;
      }
      case "id_number_unreadable":
        return "MyKad number could not be read from the photo";
      case "face_mismatch":
        return `Face match ${fmt(face.similarity)} is below the rejection floor ${floor}`;
      case "face_low_confidence":
        return `Face match ${fmt(face.similarity)} is inside the review band ${floor}–${out.threshold}`;
      case "name_mismatch":
        return `Name on card does not match what you typed (score ${fmt(nm.score)})`;
      case "name_partial":
        return `Name only partly matches what you typed (score ${fmt(nm.score)})`;
      case "no_face_in_selfie":
        return "No face found in your photo";
      case "no_face_on_card":
        return "No portrait detected on the MyKad photo";
      default:
        return reason;
    }
  }

  function tipFamilies(reasons) {
    const families = [];
    const push = (f) => { if (!families.includes(f)) families.push(f); };
    reasons.forEach((r) => {
      if (r === "no_face_on_card") push("card");
      else if (r.startsWith("id_number") || r.startsWith("name")) push(r.startsWith("name") ? "name" : "number");
      else push("face");
    });
    return families;
  }

  function renderOutcome({ tone, title, sub, lead, detail, tips, items, actionLabel, actionMode }) {
    const badge = $("#modal-failed .badge");
    if (badge) {
      badge.classList.toggle("badge--warn", tone === "warn");
      badge.classList.toggle("badge--danger", tone !== "warn");
    }
    $("#failed-title").textContent = title;
    $("#failed-sub").textContent   = sub;
    $("#failed-lead").textContent  = lead;

    const list = $("#fail-reasons");
    if (list) {
      list.innerHTML = "";
      (items || []).forEach((item) => {
        const li = document.createElement("li");
        if (item.tone === "warn") li.classList.add("is-warn");
        const dot = document.createElement("span");
        dot.className = "r-dot";
        dot.setAttribute("aria-hidden", "true");
        li.append(dot, document.createTextNode(item.text));
        list.append(li);
      });
      list.hidden = !(items && items.length);
    }

    const box = $("#failed-detail");
    box.textContent = detail || "";
    box.hidden = !detail;

    setTips(tips);
    setFailAction(actionMode, actionLabel);
    showView("form");
    openOverlay(failModal);
  }

  function explain(out) {
    const reasons = out.reasons || [];

    // every failed check gets its own line — never hide the second reason
    const items = reasons.map((reason) => ({
      text: reasonText(out, reason),
      tone: HARD_REASONS.has(reason) ? "danger" : "warn",
    }));

    const single = reasons.length === 1;
    const primary = reasons[0] || "";

    const sub = single
      ? (REASON_SUB[primary] || "We couldn’t verify your identity.")
      : `${reasons.length} checks did not pass.`;

    const lead = single
      ? (REASON_LEAD[primary] || "Check the details below, then retry.")
      : "Each failed check is listed below. Fix the details you control (MyKad number, name) first, then retry the scan.";

    const families = tipFamilies(reasons);
    const tips = families.slice(0, 2);     // two families is enough text on screen
    const needsForm = reasons.some((r) => r.startsWith("id_number") || r.startsWith("name"));

    return {
      sub,
      lead,
      items,
      detail: scoreLine(out),
      tips: tips.length ? tips : ["face"],
      actionLabel: needsForm ? "Fix details and retry" : "Try a clearer scan",
      actionMode: needsForm ? "form" : "scan",
    };
  }

  function showFailed(out) {
    const parts = out && out.checks
      ? explain(out)
      : {
          sub: "Your scan did not match your MyKad photo.",
          lead: "We couldn’t confirm your identity from the last scan. Check the tips below before trying again.",
          detail: "", tips: ["face"], items: [],
          actionLabel: "Retry face scan", actionMode: "scan",
        };

    renderOutcome({ tone: "danger", title: "Verification failed", ...parts });
  }

  function showReview(out) {
    renderOutcome({ tone: "warn", title: "Needs a manual check", ...explain(out) });
  }

  function showServiceError(err) {
    renderOutcome({
      tone: "danger",
      title: "Verification service unavailable",
      sub: "No result was assumed — nothing was approved.",
      lead: "The checks could not run. Start the service with start-server.cmd (or python server.py), then retry.",
      detail: String(err && err.message ? err.message : err),
      tips: ["face"],
      items: [],
      actionLabel: "Retry face scan",
      actionMode: "scan",
    });
  }

  /* ======================================================================
     failed actions
     ====================================================================== */
  $("#btn-retry").addEventListener("click", () => {
    const mode = $("#btn-retry").dataset.mode || "scan";
    closeFail();
    showView("form");
    if (mode === "form") {
      mykadInput.focus({ preventScroll: true });
      mykadInput.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    openScan();
  });

  $("#btn-reupload").addEventListener("click", () => {
    closeFail();
    showView("form");
    const front = $('.upload[data-slot="front"]');
    front.classList.add("is-flash");
    front.scrollIntoView({ behavior: "smooth", block: "center" });
    const input = $("#file-front");
    setTimeout(() => input.focus({ preventScroll: true }), 320);
  });

  $("#btn-continue").addEventListener("click", () => {
    toast("eKYC complete — the policy journey continues from here.");
  });

  /* ======================================================================
     toast
     ====================================================================== */
  let toastTimer = null;
  function toast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3200);
  }

  /* ======================================================================
     demo state switcher
     ====================================================================== */
  const devToggle = $("#devbar-toggle");
  const devPanel  = $(".devbar__panel");

  devToggle.addEventListener("click", () => {
    const open = devPanel.hidden;
    devPanel.hidden = !open;
    devToggle.setAttribute("aria-expanded", String(open));
    if (open) pingService();
  });

  document.addEventListener("click", (e) => {
    if (!$("#devbar").contains(e.target) && !devPanel.hidden) {
      devPanel.hidden = true;
      devToggle.setAttribute("aria-expanded", "false");
    }
  });

  $("#btn-sample").addEventListener("click", () => {
    devPanel.hidden = true;
    devToggle.setAttribute("aria-expanded", "false");
    runSampleDemo();
  });

  function jumpTo(target) {
    if (state.busy) return;

    state.name  = nameInput.value.trim() || "Leong SK";
    state.mykad = digitsOf(mykadInput.value) || "990101145678";

    closeScan();
    closeFail();

    if (target === "form") {
      showView("form");
    } else if (target === "scan") {
      showView("form");
      openScan();
    } else if (target === "verifying") {
      showView("verifying");
      resetSteps();
      setStep("doc", "done");
      setStep("name", "done");
      setStep("live", "skip");
      setStep("match", "active");
    } else if (target === "review") {
      showReview({
        decision: "review",
        reasons: ["face_low_confidence", "name_mismatch"],
        threshold: 0.38,
        review_floor: 0.28,
        checks: {
          id_number: { claimed: "990101145678", on_card: "990101145678", match: true, readable: true, candidates: [] },
          name: { claimed: "Leong adfsafs", on_card: "LEONG SENG KHUAN", score: 0, match: false, status: "mismatch", checked: true },
          face: { selfie_faces: 1, card_faces: 1, similarity: 0.306, threshold: 0.38, match: false },
        },
      });
    } else if (target === "verified") {
      showVerified(null);
    } else if (target === "failed") {
      showView("form");
      openOverlay(failModal);
    } else if (target === "sample") {
      runSampleDemo();
    }
  }

  $$("[data-jump]").forEach((btn) =>
    btn.addEventListener("click", () => {
      devPanel.hidden = true;
      devToggle.setAttribute("aria-expanded", "false");
      jumpTo(btn.dataset.jump);
    })
  );

  /* ---------- service health ---------- */
  async function pingService() {
    const label = $("#svc-status");
    const row = label ? label.closest(".devbar__status") : null;
    try {
      const res = await fetch(`${API_BASE}/health`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const info = await res.json();
      label.textContent = `service online · threshold ${info.threshold}`;
      if (row) row.classList.remove("is-off");
    } catch {
      label.textContent = "service offline — run start-server.cmd";
      if (row) row.classList.add("is-off");
    }
  }

  /* ======================================================================
     boot
     ====================================================================== */
  showView("form");
  mykadInput.value = formatMyKad(mykadInput.value);
  pingService();

  // deep-link a state for demos / screenshots: index.html?state=verified
  const deepLink = new URLSearchParams(window.location.search).get("state");
  if (deepLink && ["form", "scan", "verifying", "verified", "failed", "review", "sample"].includes(deepLink)) {
    jumpTo(deepLink);
  }
})();
