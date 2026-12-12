---
name: scroll-world
description: Build immersive scroll-driven cinematic landing pages from local or supplied video clips and stills, using a dependency-free browser scrub engine. Free-only adaptation for seamless scene transitions, mobile posters and reduced-motion fallbacks; no paid generation service.
license: MIT
---

# Scroll World — local/free edition

Build a real scroll-driven story using the MIT-licensed portable engine in `references/scrub-engine.js`. This is a reduced, local-first adaptation of [oso95/scroll-world](https://github.com/oso95/scroll-world), not its hosted-generation workflow. See [provenance](references/sources.md) and [LICENSE](LICENSE).

## Hard limits

Do not install or invoke Monid, Higgsfield, paid image/video APIs, paid Codex image generation, or any credit-based service. Do not ask for API keys, create accounts, upload private assets, buy credits, or enable automatic dependency installation. Use existing project tools, user-supplied media or locally generated/recorded media whose rights permit use. If no suitable footage or free local renderer is available, make a static accessible prototype using local stills and explicitly state that the continuous camera flight is not delivered.

## Workflow (load only what is needed)

1. Identify the product, audience, story beats, existing design system and target devices. Reuse existing branding, content and working navigation. Choose 2–5 scenes; choose a coherent camera direction and a modest asset budget.
2. Inventory available local footage, stills, and authorized local rendering tools (for example Blender, a local 3D scene, or an existing browser animation recorded locally). No tool is installed automatically. Render or obtain clips with compatible aspect ratios, frame rates and a consistent look. Prefer actual local 3D camera paths for continuous flight rather than interpolating unrelated still images.
3. For each adjacent clip, use the actual last decoded frame of the previous segment and the first decoded frame of the next as boundary references. Design connectors to match these endpoints, or use one continuous locally rendered clip split into segments. With installed FFmpeg/FFprobe, inspect dimensions, duration, keyframes and seam frames. For playback, prefer H.264 MP4, no audio, short GOP (e.g. 8 desktop, 4 mobile where appropriate), and faststart. Example for an existing local clip:
   ```bash
   ffmpeg -i input.mp4 -an -c:v libx264 -pix_fmt yuv420p -crf 20 -g 8 -movflags +faststart output.mp4
   ```
   Compare actual decoded boundary frames; lossy encoding can change pixel values. Do not claim identical frames or seamless flight without visual/decoded evidence.
4. Read `references/index-template.html` for the config shape and the engine's header for supported options. Copy the engine into the target project only on request, preserving its notice. Use trusted same-origin asset URLs and trusted hrefs (never javascript: or data: navigation), validate config including CSS colors and IDs, and do not pass arbitrary remote or user-provided HTML. Mount once on a dedicated page: upstream engine has no disposal API; do not repeatedly mount it in an SPA without implementing and testing listener/blob cleanup. Keep static semantic content and links available even when video or JavaScript fails.
5. Serve locally through the project's existing dev server, not a file:// URL. Test keyboard navigation, focus, mobile, desktop, fast scroll, missing media, reduced motion and disabled JS. The upstream engine uses stills for reduced motion; verify all sections remain readable. Check that real CTA targets work, no unneeded third-party requests occur, and no content is fabricated. Check performance and media size before shipping.
6. Fix observed issues, rerender, compare, and stop after at most three correction passes or when requested scope is verified. Record actual checks and unresolved gaps. Do not deploy, buy services, or publish without authorization.

Optional: `references/knockout.py` is the upstream local background-removal helper; use only with existing Pillow, trusted input paths and a separate output directory. Review before running. It is not required for scroll playback.
