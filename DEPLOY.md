# Deploy note

Vercel skips builds whose commit changes only files under archive/ (see ignoreCommand in vercel.json).
This file exists so a deploy can be triggered without touching site code or Vercel settings.
