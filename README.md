# Unee Studio

A local web app for generating consistent Unee lifestyle images with Gemini and reference photos.

## Run it

```bash
cd unee-studio
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export GEMINI_API_KEY="your-key-from-google-ai-studio"
python app.py
```

Open <http://127.0.0.1:5000>. You can also enter the key in the app; it is sent only to the local server for that generation and is not saved.

The three supplied Unee photos are loaded automatically. You may add up to seven more references in the browser. Generated batches are saved under `outputs/` and can be downloaded individually or as a ZIP.

