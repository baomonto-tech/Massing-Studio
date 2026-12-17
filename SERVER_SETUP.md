# Deploying Massing Studio on Your Server Computer

This folder is completely self-contained and ready to copy onto your dedicated server machine.

## Option A — Docker (Recommended, 1 Command)
```bash
docker compose up -d --build
```
Then open `http://<your-server-ip>:4173` in any browser on your LAN.
All saved projects persist automatically inside `./server/data/`.

## Option B — Direct Node.js (>= 18, Zero Extra Server Dependencies)
```bash
npm install
npm run build
npm run start:server
```
Default port is `4173` (override via `PORT=8080 npm run start:server`).

## Features Enabled When Hosted on Your Server
- **Multi-Project Disk Storage**: Save and reload unlimited projects via the **Share / Server Sync** modal (`POST /api/projects`, `GET /api/projects/:id`).
- **Team Shareable Links**: Generate viewer (`?project=<id>&role=viewer`) or contributor (`?project=<id>&role=contributor`) links across your studio network.
- **Optional Server-Side Photoreal Relay**: Set `COMFYUI_URL` or `GEMINI_API_KEY` in `docker-compose.yml` to bridge local Stable Diffusion / ComfyUI or Gemini Image rendering without storing keys in the browser.
