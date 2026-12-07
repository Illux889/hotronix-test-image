# Hotronix API tester

Local tool for trying the Hotronix IQ API (`iq.hotronix.com/api/v2`): list machines,
send an image to a projector station, calibrate projectors.

## Run on any Windows PC

1. Install Node.js (https://nodejs.org) if it is not there.
2. Put the API key in `hotronix-key.txt` in this folder (or `Documents\hotronix api.txt`).
3. For "Host it": install the GitHub CLI (`winget install GitHub.cli`) and run
   `gh auth login` once with the account that owns the test repo. Without it, paste a
   public image link into fileUrl yourself.
4. Double-click `start.cmd`. The browser opens http://localhost:8787. Close the black
   window to stop.

Notes:
- The page cannot run on its own: Hotronix blocks direct browser calls (no CORS), so
  `server.mjs` relays them and adds the key, which never reaches the browser.
- The key is read on every request (first line, with or without `Bearer `). Override
  the location with `$env:HOTRONIX_KEY_FILE`.
- Hotronix downloads the image from `fileUrl`, so it must be public. "Host it" pushes the
  converted image to the public GitHub repo `Illux889/hotronix-test-image` (via the
  `gh` CLI login) and uses its raw.githubusercontent.com link. Delete that repo after
  testing. Set `$env:GITHUB_REPO=""` to switch this off.
- PDFs are converted to an image in the browser with pdf.js. Keep the tab in front
  while it renders: browsers pause the drawing in background tabs.
- Size on the platen comes from `width`/`height` in **millimetres** (verified: a
  400 × 500 mm PDF page sent as width 400, height 500 measured correctly). The app
  fills these from the PDF page size automatically; pixel count only affects sharpness.

## Findings (tested 2026-12-04)

- `GET /machines` works but returns 500 on about every other call; the proxy retries GETs.
- `show_projector` needs the nested `foreground: {…}` shape; the flat shape returns 500.
- `fileUrl` must be a public PNG/JPG that opens without a login. Anything Hotronix cannot
  download as an image (login pages, data URLs, non-image links) returns a bare 500, not
  the documented JSON error. monday.com `protected_static` links redirect to a login page.
- `"Uh-oh! We encountered an issue while sending the layout for display."` means the
  press is switched off / offline.
- Works (press on): PNG, PNG with transparency and 24-bit BMP at 800×1000 px.
  Fails with 500: the same logo at 2362×2953 px (150 DPI). Exact size limit unknown.
- Units for x / y / width / height are not documented.
