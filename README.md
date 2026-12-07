# Quotation Hub — Commercial / Technical Proposal

A standalone platform with its own URL, backend, Google Sheet and user list. Architecture, sign-in and permissions match Project Hub.

- URL (after it goes live): <https://asana-sec.github.io/quotation-hub/>
- **Super admins (3)**: `sam.secov@gmail.com`, `szesian.mitosc@gmail.com`, `eileen.secov@gmail.com` (listed in SUPER_ADMINS in `assets/core.js`)
- The Google sign-in Client ID is the same as Project Hub's

> This repo is public. Client lists, phone numbers and real quotation content must never go into the code. They are loaded after launch with **Import from Excel** inside the app.

## Features

- **Running number**: `Q/YYMM-XXX`, e.g. `Q/2612-001`
  - Shared across the whole company and restarts at 001 every month. YYMM comes from the quotation's **Date** field.
  - A deleted number is never reused.
- **Revisions**: on every save after editing, you choose:
  - **Yes**: the number gets `-R1`, `-R2`… and the previous version stays in the history.
  - **No**: keep the number and overwrite.
  - Either way, an approved quotation goes back to Draft.
- **Approval**: Draft → Approved.
  - Only the account linked to the **Approved by** name, or a super admin, can approve.
  - Draft PDF / Excel files carry a DRAFT mark.
  - **Waiting for my approval** lists the quotations waiting for you.
- **Output**: a Commercial Proposal and a Technical Proposal, each as PDF or Excel, laid out like `Commercial Proposal_Q_KP2SB-26-09`.
  - The TP shows QUOTED in place of prices.
  - Excel keeps the formulas (Qty × Unit price, SUM).
- **Database**: global search (number, company, subject, ref, item descriptions, people) plus filters (department, status, month, company, prepared by, approver, sort).
  - The list can be exported to Excel.
  - Every quotation records who last modified it and when, and keeps a log of all versions and activity.
- **Share link**: **Copy link**. Only people with access can open it. **Share…** gives individual people view or edit access.
- **Drop-down lists**: Company (with address / Tel / Fax / Delivery terms), Attention, Account manager (with H/P), Payment terms, Validity, Prepared by, Approved by.
  - Values typed by hand are added to the list automatically.
  - Tel, Fax and Delivery terms are saved with the company the first time and filled in automatically after that. They can still be changed on each quotation. If a value differs from the saved one, a checkbox appears: tick "Also update the saved company details" to overwrite the company list.
- **Currency (required)**: every quotation must choose Ringgit Malaysia (MYR) or US Dollar (USD). New quotations have no default.
  - The column headers, TOTAL, the first T&C line ("Prices quoted are in …") and the register follow the chosen currency.
  - The register shows totals separately per currency and can be filtered by currency.
  - USD quotations do not print the exchange-rate clause (it ties Ringgit prices to the USD rate).
  - Quotations saved before this feature existed count as MYR.
- **Terms and conditions**: fixed T&C plus optional lines.
  - Optional: Payment Milestone; the exchange-rate clause (leave Exchange rate empty and the clause is not printed).
  - Each line in **Remarks** becomes one extra term.

**Permissions (same as Project Hub, by department)**: each person gets a level per department (Project / Service / Contract / SCM).

| Level | What they can do |
|---|---|
| — | No access to the department. They still see quotations shared with them or waiting for their approval. |
| Viewer | See and download every quotation of the department. |
| Contributor | Create quotations and edit their own. |
| Editor | Edit and delete any quotation of the department. |
| Manager | Everything an Editor can do, plus edit and delete drop-down entries and saved companies. |
| Super admin | Everything, including Users & access, Import from Excel and linking approver accounts. |

## Launch steps (Sam, about 10 minutes)

1. Open <https://script.google.com/> with the account that will hold the data → **New project**. Rename it `Quotation Hub API`.
2. Paste the whole of `apps-script/Code.gs` into `Code.gs`.
3. In the left panel, next to Files, click **+ → Script**, name it `Core`, and paste the whole of `assets/core.js` into it.
4. ⚙️ **Project Settings** → Time zone: `(GMT+08:00) Kuala Lumpur`.
5. Back in `Code.gs`, choose **setup** from the function menu → **Run** → authorise (unverified app → Advanced → Go to Quotation Hub API). This creates the Google Sheet `Quotation Hub — Data` with the default drop-down entries.
6. **Deploy → New deployment** → Web app. Execute as **Me**, Who has access **Anyone**. Copy the **Web app URL** (ending in `/exec`) and give it to 小助.
7. 小助 puts it in `config.js` (and raises `config.js?v=` in index.html by 1), then pushes.
8. Sign in with sam.secov@gmail.com:
   1. **Users & access**: add colleagues and set their department levels.
   2. **Companies & lists → Import from Excel**: choose the private file `100_Todo/outputs/quotation-platform-data/2026-12-07_quotation-hub-initial-import.xlsx`. It holds 88 companies, the Account manager H/P, and the Walter / Sam approver accounts.
   3. Check that **Approved by** shows both Walter and Sam as linked. An approver's account must also be added under Users & access before they can approve.

> Whenever Code.gs or core.js changes later, paste both files again, then **Deploy → Manage deployments → ✏️ → New version**. The URL stays the same.
> Keep the Google Sheet tabs as plain ranges. **Do not** convert them to Tables.

## Local testing

Open `http://localhost:8771/?demo` (launch.json name `quotation-hub`). Add `&reset` to clear the example data and `&as=<email>` to switch account.

Example accounts:

| Account | Role |
|---|---|
| Sam | Super admin, linked to the approver "Sam" |
| Walter | Project manager, Service editor, linked to the approver "Walter" |
| M. Fittrie | SCM contributor, Project viewer |
| Alisa | SCM editor |
| Viewer | Contract viewer |

## File structure

| File | Purpose |
|---|---|
| `index.html` | Page entry point |
| `config.js` | Settings (API URL, Client ID, company letterhead) |
| `assets/core.js` | Permission and data rules, shared by the page and the backend (pasted into the backend as Core.gs) |
| `assets/api.js` | Data layer (demo-mode example data / Google backend) |
| `assets/docs.js` | CP / TP output as PDF, Excel and the on-screen preview |
| `assets/app.js` | All screens and actions |
| `assets/style.css` | Styles |
| `assets/logo.png` | Letterhead logo |
| `apps-script/Code.gs` | Google backend |
