# Yug Brahmbhatt, portfolio

Live: https://yug-brahmbhatt-portfolio.vercel.app

A one-page portfolio set in one scene: a dusk sky over hills, and a flock of
birds simulated on the GPU. After you press and hold, the flock writes the name
letter by letter. As you scroll, it unwrites the name and flies into a
formation for each project:

- [ORVEXA](https://github.com/yug0973/ORVEXA): an orbit with two colliding satellites
- [InterviewAI Pro](https://github.com/yug0973/interviewai-pro): a waveform
- [Analytics Engine](https://github.com/yug0973/analytics-engine): streams converging
- [AI Mentor](https://github.com/yug0973/ai-mentor): a branching path

## Stack

- three.js `WebGPURenderer` with TSL compute shaders (it falls back to WebGL 2
  where WebGPU is missing); up to 240,000 birds, fewer on phones and slower GPUs
- GSAP (ScrollTrigger, SplitText) and Lenis for the scroll
- Vite and TypeScript (strict)
- Noto Serif Display and Archivo, both under the SIL Open Font License
  (`public/fonts`)

With reduced motion turned on, or without a usable GPU, the page is a plain,
readable document.

## Run it

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check, then build to dist/
```

## Layout

- `src/flock`: the simulation, the formations and how the birds are drawn
- `src/scenes`: the director that maps scroll to formations, the opening, titles
- `src/world`: sky, hills, clouds and the camera path
- `src/ui`, `src/styles`: the page around the canvas
