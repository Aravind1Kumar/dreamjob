# DreamJob — UK & Global Visa-Aware Job Discovery & Application Studio

DreamJob is a zero-dependency Node.js web application (using Node 24's built-in `node:sqlite`, `fetch`, and `http` server) that discovers open roles across **any discipline, role level, visa type, and location**, scores them against your profile, and gives you an end-to-end **Application Studio + Pipeline Tracker**.

## Features
- **Unrestricted Multi-Filter Role Discovery:** Filter by any free-text role/keyword, discipline/category (Software, Quant/FinTech, Data/AI/ML, Product Management, Tech Consulting, Cloud/Security, Design, Finance, Operations, or General), experience level (Internship, Industrial Placement, Graduate Scheme, Junior, Mid, Senior), visa sponsorship signal, location, work mode (Remote/Hybrid/On-site), and excluded keywords.
- **Live Job Sources (Zero API Key Required Out of the Box):**
  - **Company ATS Boards:** Direct Greenhouse & Lever public JSON feeds (add or toggle any company slug in *Profile & Sources*).
  - **Arbeitnow API:** Live European/UK/remote roles with `visa_sponsorship` flags.
  - **Remotive API:** Global remote roles across engineering, product, data, design, finance, and operations.
  - **GitHub UK 2027 Tracker:** Live parser for community UK early-career internship tables.
  - **Optional UK/Global APIs:** Plug in free Adzuna or Reed.co.uk API keys in *Profile & Sources* for broad cross-industry search.
  - **Manual URL / JD Importer:** Import any role from LinkedIn, Workday, Gradcracker, or Bright Network.
- **Apply Studio:**
  - Generates an ATS-friendly, printable **1-page CV HTML** (exportable via **Print / Save as PDF**).
  - Pre-fills **portal screening & visa sponsorship answers** deterministically from your profile.
  - Generates a **tailored cover letter** (uses a built-in deterministic engine by default, or optional Gemini / OpenAI-compatible AI polishing if configured).
- **Application Tracker:** Track applications (`Saved` → `Ready to Apply` → `Applied` → `Assessment / OA` → `Interview` → `Offer` / `Rejected`) with deadlines, notes, and one-click CSV export.

## Quick Start

```powershell
cd C:\Users\lenovo\.gemini\antigravity\scratch\role-radar
node server.js
```

Then open **http://127.0.0.1:3456** in your browser.

## Run Tests

```powershell
node --test tests/smoke.test.js
```
