import io
import json
import os
import random
import threading
import time
import uuid
import zipfile
from datetime import datetime
from pathlib import Path

from flask import Flask, jsonify, render_template, request, send_file, send_from_directory
from google import genai
from google.genai import types
from PIL import Image
from tenacity import retry, stop_after_attempt, wait_exponential

ROOT = Path(__file__).parent.resolve()
REFERENCE_DIR = ROOT / "static" / "references"

if os.getenv("VERCEL"):
    OUTPUT_DIR = Path("/tmp/unee-outputs")
else:
    OUTPUT_DIR = ROOT / "outputs"

OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 80 * 1024 * 1024
jobs = {}
jobs_lock = threading.Lock()

PRODUCT_SPEC = """Unee is a compact, lap-sized conversational plush companion for children, approximately 25 cm (9.8 inches) tall including its horns. The attached reference photos are the definitive source for exact dimensions, proportions, scale, colors, face, fur, horns, arms, and design. Unee has one continuous rounded egg-shaped plush body with a broad slightly flattened base, covered in long shaggy pale moss-green fur. It has exactly two small rounded side arms with no hands; exactly two short golden-yellow, subtly ridged horns; and exactly two oversized glossy digital-looking eyes with cyan-blue outer iris borders, very dark centers, and controlled white highlights. The eyes are close together, equally sized, and aligned. Unee has no visible mouth, nose, eyebrows, eyelids, ears, legs, feet, tail, beak, antennae, clothes, accessories, buttons, logos, text, camera, grille, holes, chest panel, or conventional screen. Do not reinterpret Unee as an owl, bird, alien, robot, ordinary stuffed animal, or human-shaped character."""

MASTER_STYLE = """Create a highly realistic lifestyle photograph showing a child having a natural conversation with Unee. Treat every attached image as a strict product-identity reference, but create a new child, room, pose, clothing, and composition. Unee must be lap-sized, fully visible, physically supported, upright or naturally held, unobstructed, and mostly front-facing. Keep both glossy blue eyes, both yellow horns, rounded body, and both small arms visible whenever the camera angle allows. The child looks toward Unee rather than posing for the camera and has realistic anatomy, hands, skin, posture, clothing folds, and an age-appropriate natural expression. Make it feel like a spontaneous recent-iPhone photo taken by a parent: ordinary believable light, slight lived-in clutter, modest depth of field, realistic contact shadows and dynamic range, slight sensor noise, and subtly imperfect handheld framing. Avoid cinematic grading, studio lighting, luxury interiors, excessive blur, airbrushed skin, CGI texture, perfect symmetry, floating or duplicate objects, extra children, malformed hands, text, captions, logos, watermarks, borders, rounded frames, UI, and collages."""

SCENES = {
    "living_room": "A child aged six to eight sits cross-legged on a textured family living-room rug, leaning forward while telling Unee about their day. Soft side-window daylight, ordinary sofa, children's books, storage baskets, modest clutter, low seated-parent viewpoint.",
    "bedtime": "A child is propped against pillows before bedtime, holding Unee securely near their lap while talking quietly. Warm bedside lamp mixed with faint room light, rumpled bedding, one children's book, believable low-light phone noise.",
    "playroom": "A child sits on a comfortable playroom rug talking with Unee while colorful blocks remain secondary. Normal window light, used rather than staged environment, Unee unobstructed.",
    "outdoor": "A child sits with Unee on a casual blanket in a slightly imperfect family backyard, responding to something Unee said. Soft diffused daylight, uneven grass, basket, distant outdoor toys.",
    "reading": "A child in a cozy home reading corner pauses to explain a story to Unee. Angle the picture book away to prevent readable text. Soft window light, ordinary cushions and a small bookcase.",
    "kitchen": "A child at an ordinary wooden kitchen table after school talks to Unee about an abstract drawing. Colored pencils, backpack, soft late-afternoon light; no readable words.",
}

VARIATIONS = [
    "Capture the child mid-sentence with a subtle natural hand gesture.",
    "Capture a quiet listening moment with the child's attention directed toward Unee.",
    "Capture a natural conversational pause with a thoughtful expression.",
    "Capture a small spontaneous laugh directed toward Unee, not the camera.",
]

def build_prompt(direction, scene_key, image_number):
    if scene_key == "auto":
        scene = random.choice(list(SCENES.values()))
    elif scene_key == "custom":
        scene = direction
    else:
        scene = SCENES.get(scene_key, SCENES["living_room"])
    custom = direction.strip() or "Create a warm, authentic conversation and choose natural details appropriate to the scene."
    return f"""IMAGE {image_number}\n\nPRODUCT IDENTITY:\n{PRODUCT_SPEC}\n\nPHOTOGRAPHIC DIRECTION:\n{MASTER_STYLE}\n\nCREATIVE DIRECTION FROM USER:\n{custom}\n\nSCENE:\n{scene}\n\nMOMENT:\n{random.choice(VARIATIONS)}\n\nFINAL CHECK: exactly two blue eyes, two yellow ridged horns, two pale-green side arms, no mouth, no nose, no legs or feet; pale moss-green long fur; correct lap-sized scale; Unee mostly front-facing and fully visible; one realistic photograph in the requested aspect ratio."""

def image_from_upload(file):
    image = Image.open(file.stream).convert("RGB")
    image.thumbnail((2048, 2048))
    return image.copy()

@retry(stop=stop_after_attempt(4), wait=wait_exponential(multiplier=2, min=4, max=40), reraise=True)
def generate_one(client, model, prompt, references, aspect_ratio, image_size):
    # google-genai releases do not all expose the same ImageConfig fields.
    # Older versions accept aspect_ratio but reject image_size during Pydantic
    # validation. Build the config from the fields supported by the installed
    # SDK so generation still works (older SDKs use the model's default size).
    image_config_options = {"aspect_ratio": aspect_ratio}
    supported_fields = getattr(types.ImageConfig, "model_fields", {})
    if "image_size" in supported_fields:
        image_config_options["image_size"] = image_size

    response = client.models.generate_content(
        model=model,
        contents=[prompt] + [image.copy() for image in references],
        config=types.GenerateContentConfig(
            response_modalities=["TEXT", "IMAGE"],
            image_config=types.ImageConfig(**image_config_options),
        ),
    )
    for candidate in getattr(response, "candidates", []) or []:
        for part in getattr(getattr(candidate, "content", None), "parts", []) or []:
            if getattr(part, "inline_data", None) is not None:
                return part.as_image()
    for part in getattr(response, "parts", []) or []:
        if getattr(part, "inline_data", None) is not None:
            return part.as_image()
    raise RuntimeError("Gemini returned no image. Check quota, safety filters, and the selected model.")

def update_job(job_id, **values):
    with jobs_lock:
        jobs[job_id].update(values)

def run_job(job_id, config, references, api_key):
    run_dir = OUTPUT_DIR / job_id
    run_dir.mkdir(parents=True, exist_ok=True)
    client = genai.Client(api_key=api_key)
    results, prompts = [], []
    try:
        update_job(job_id, status="generating")
        for i in range(1, config["count"] + 1):
            prompt = build_prompt(config["direction"], config["scene"], i)
            prompts.append(prompt)
            output = generate_one(client, config["model"], prompt, references, config["aspect_ratio"], config["image_size"])
            name = f"unee_{i:02d}.png"
            output.save(run_dir / name)
            results.append(name)
            update_job(job_id, completed=i, results=results.copy())
            if i < config["count"] and config["delay"]:
                time.sleep(config["delay"])
        (run_dir / "prompts.json").write_text(json.dumps(prompts, indent=2))
        (run_dir / "settings.json").write_text(json.dumps(config, indent=2))
        update_job(job_id, status="complete")
    except Exception as exc:
        update_job(job_id, status="error", error=str(exc))

@app.get("/")
def index():
    refs = sorted(p.name for p in REFERENCE_DIR.glob("*.*"))
    return render_template("index.html", references=refs)

@app.post("/api/generate")
def start_generation():
    form = request.form
    api_key = (form.get("api_key") or os.getenv("GEMINI_API_KEY") or "").strip()
    if not api_key:
        return jsonify(error="Add a Gemini API key in Settings or set GEMINI_API_KEY."), 400
    count = min(20, max(1, int(form.get("count", 4))))
    config = {
        "count": count,
        "direction": form.get("direction", ""),
        "scene": form.get("scene", "auto"),
        "aspect_ratio": form.get("aspect_ratio", "4:5"),
        "image_size": form.get("image_size", "2K"),
        "model": form.get("model", "gemini-3.1-flash-image"),
        "delay": min(60, max(0, int(form.get("delay", 2)))),
        "created_at": datetime.now().isoformat(timespec="seconds"),
    }
    references = []
    for path in sorted(REFERENCE_DIR.glob("*.*")):
        try:
            references.append(Image.open(path).convert("RGB"))
        except Exception:
            pass
    for file in request.files.getlist("references")[:7]:
        if file and file.filename:
            try:
                references.append(image_from_upload(file))
            except Exception:
                return jsonify(error=f"Could not read reference: {file.filename}"), 400
    references = references[:10]
    if not references:
        return jsonify(error="At least one valid reference image is required."), 400
    job_id = datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:6]
    jobs[job_id] = {"id": job_id, "status": "queued", "count": count, "completed": 0, "results": [], "error": None}
    threading.Thread(target=run_job, args=(job_id, config, references, api_key), daemon=True).start()
    return jsonify(jobs[job_id]), 202

@app.get("/api/jobs/<job_id>")
def get_job(job_id):
    job = jobs.get(job_id)
    return jsonify(job) if job else (jsonify(error="Job not found"), 404)

@app.get("/outputs/<job_id>/<filename>")
def output_file(job_id, filename):
    return send_from_directory(OUTPUT_DIR / job_id, filename)

@app.get("/api/jobs/<job_id>/download")
def download_batch(job_id):
    run_dir = OUTPUT_DIR / job_id
    if not run_dir.exists():
        return jsonify(error="Batch not found"), 404
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in run_dir.iterdir():
            archive.write(path, path.name)
    data.seek(0)
    return send_file(data, mimetype="application/zip", as_attachment=True, download_name=f"unee-{job_id}.zip")

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")), debug=True)
