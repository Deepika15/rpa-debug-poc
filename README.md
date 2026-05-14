# RPA + n8n POC (CSV Logs + Blue Prism + SDD)

## What this is
A demo that showcases n8n as an RPA triage assistant:

- React UI uploads:
  - CSV log file
  - Blue Prism `.bprelease` file
  - SDD (doc/docx/pdf/txt) document
- n8n workflow receives the files, extracts usable text, calls OpenAI to:
  - identify the most likely **stage** where the error occurred
  - highlight **highest priority** errors first
  - propose **possible solutions / next actions**
- UI renders a prioritized, animated report.

---

## 1) Start n8n (local)
You can run n8n using `npx` (no global install):

```bash
npx n8n
```

Then open:

- http://localhost:5678

### Import the workflow
In n8n UI:

- Workflows -> Import from File
- Import: `n8n/workflows/rpa_log_triage.json`
- Open the workflow and **activate** it

Note: The React UI calls the **production webhook** (`/webhook/...`). If the workflow is not activated, n8n will only show a **test webhook** (`/webhook-test/...`) and the UI will get "webhook is not registered".

### Configure OpenAI key
This POC is designed to run inside a bank network with no public connectivity. Configure your **internal Azure OpenAI (on-prem/private)** endpoint variables before starting n8n:

```bash
export AZURE_OPENAI_ENDPOINT="https://YOUR_INTERNAL_AOAI_HOST"
export AZURE_OPENAI_DEPLOYMENT="YOUR_DEPLOYMENT_NAME"
export AZURE_OPENAI_API_KEY="YOUR_KEY"
export AZURE_OPENAI_API_VERSION="2024-02-15-preview"
```

Then start n8n again.

---

## 2) Start the React UI

```bash
cd frontend
npm install
npm run dev
```

Create `frontend/.env`:

```bash
VITE_N8N_WEBHOOK_URL=http://localhost:5678/webhook/rpa-log-triage
```

Open:

- http://localhost:5173

---

## Notes
- This is a POC. The `.bprelease` parsing is “best-effort”: we extract metadata/strings where possible and still provide value by correlating with log patterns.
- If your logs contain stage markers (process name, page, object, step), the model can pinpoint the stage much better.
