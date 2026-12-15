<div align="center">

# Yug Brahmbhatt · Portfolio

**A one-page portfolio set in a single dusk scene. A flock of up to 240,000 birds, simulated on the GPU, writes my name and then flies into a formation for each project.**

### [yug-brahmbhatt-portfolio.vercel.app](https://yug-brahmbhatt-portfolio.vercel.app)

[![Live site](https://img.shields.io/badge/live-yug--brahmbhatt--portfolio.vercel.app-141B33?style=for-the-badge&logo=vercel&logoColor=white)](https://yug-brahmbhatt-portfolio.vercel.app)

[![three.js](https://img.shields.io/badge/three.js-r187%20WebGPU-000000?style=flat-square&logo=threedotjs&logoColor=white)](https://threejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white)](https://vite.dev)
[![GSAP](https://img.shields.io/badge/GSAP-3.15-0AE448?style=flat-square&logo=greensock&logoColor=black)](https://gsap.com)
[![Deployed on Vercel](https://img.shields.io/badge/deployed%20on-Vercel-000000?style=flat-square&logo=vercel&logoColor=white)](https://yug-brahmbhatt-portfolio.vercel.app)

<img src="docs/media/write-in.webp" alt="The flock gathers over the dusk sky and writes YUG BRAHMBHATT letter by letter" width="100%">

<sub>Recorded from the live site: after you press and hold, the flock writes the name.</sub>

</div>

---

## Contents

- [Overview](#overview)
- [Featured projects](#featured-projects)
- [How it works](#how-it-works)
- [Accessibility and fallbacks](#accessibility-and-fallbacks)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [Deployment](#deployment)
- [Contact](#contact)

## Overview

The whole site is one continuous scene: a dusk sky over hills, three layers of cloud, and a flock of starlings. There are no separate pages and no card grid. Scrolling moves the camera through the evening, and the flock carries the story.

1. **Opening.** Press and hold (mouse, touch, Space or Enter) to begin. The flock gathers over the hills and writes the name letter by letter, each letter's outline first, then its fill.
2. **Work.** As you scroll, the name unwrites in the order it was written, and the birds fly into a formation built for each project.
3. **Also built, How I work, Contact.** The flock steps back, stars come out, and the scene ends on contact details.

<div align="center">
<img src="docs/media/scroll-into-orvexa.webp" alt="Scrolling: the name unwrites into a murmuration, which flies into ORVEXA's orbit" width="100%">
<sub>Scrolling on: the name unwrites and the flock flies into ORVEXA's orbit.</sub>
</div>

## Featured projects

Each project gets its own formation, drawn from what the project does.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="https://github.com/yug0973/ORVEXA"><img src="docs/media/orvexa.jpg" alt="ORVEXA: a sphere with two orbit rings and two satellites"></a>
      <h3><a href="https://github.com/yug0973/ORVEXA">ORVEXA</a></h3>
      <p>Tracks satellites live and screens them for collision risk.</p>
      <p><b>Formation:</b> a sphere, two inclined orbits and two satellites that collide and re-form.</p>
      <sub>Python · FastAPI · Skyfield · React · TypeScript · CesiumJS · WebSockets</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://github.com/yug0973/interviewai-pro"><img src="docs/media/interviewai-pro.jpg" alt="InterviewAI Pro: a symmetric bar waveform"></a>
      <h3><a href="https://github.com/yug0973/interviewai-pro">InterviewAI Pro</a></h3>
      <p>Live voice mock interviews that follow up on your last answer.</p>
      <p><b>Formation:</b> a symmetric voice waveform across the full width.</p>
      <sub>React · TypeScript · Node.js · WebSockets · PostgreSQL · Redis · BullMQ</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="https://github.com/yug0973/analytics-engine"><img src="docs/media/analytics-engine.jpg" alt="Analytics Engine: six streams converging into one bright pulse"></a>
      <h3><a href="https://github.com/yug0973/analytics-engine">Analytics Engine</a></h3>
      <p>A high-throughput Kafka pipeline for live metrics and alerts.</p>
      <p><b>Formation:</b> six streams converging into one pulse, with the title set in the sky behind them.</p>
      <sub>Node.js · Apache Kafka · PostgreSQL · Redis · WebSockets · React · Docker</sub>
    </td>
    <td width="50%" valign="top">
      <a href="https://github.com/yug0973/ai-mentor"><img src="docs/media/ai-mentor.jpg" alt="AI Mentor: a branching tree whose nodes light up in sequence"></a>
      <h3><a href="https://github.com/yug0973/ai-mentor">AI Mentor</a></h3>
      <p>A learning roadmap as a graph that re-routes at every checkpoint.</p>
      <p><b>Formation:</b> a branching path whose checkpoints light up in turn.</p>
      <sub>React · TypeScript · Node.js · FastAPI · PostgreSQL · Prisma · Gemini</sub>
    </td>
  </tr>
</table>

**Also built:** [SmartDemand](https://github.com/yug0973/SmartDemand), demand forecasting and production planning (Next.js, Python, machine learning), and [Expense Tracker](https://github.com/yug0973/Expense-Tracker-App), which tracks spending and savings goals and works out how much is safe to spend each day (Flutter).

## How it works

### The flock

- **GPU simulation on both backends.** On WebGPU the flock runs as a TSL compute kernel over storage buffers, and the renderer reads the same buffers, so particle data never leaves the GPU. Where WebGPU is missing, the same TSL behaviour runs as a WebGL 2 ping-pong pass over float render targets.
- **Boids at 240,000 birds.** A bird cannot visit its neighbours one by one at that count. Once per frame the flock is summarised on a coarse 3D grid, and each bird reads its neighbourhood (density and heading) from that grid.
- **Formations as springs.** In a formation, each bird is a critically damped spring pulled towards its own spot in the shape. Birds outside the shape keep flocking. Between two scenes the targets cross-fade, so the flock flies from one shape to the next.
- **Near birds become starlings.** Distant birds are soft points of light. The few that pass close to the camera turn into small dark silhouettes against the sky.

### The name

The name's letters are drawn from the page's real heading: each glyph is rasterised where the page lays it out, and its outline and fill are sampled into bird targets. Every sample carries a write order, letter by letter in reading order, outline before fill, top to bottom. One progress value writes the name and another unwrites it in the same order. The heading stays in the page for screen readers; only its painted letters step aside for the birds.

### Scroll direction

A director maps scroll position to a sequence of stations (the opening, the four projects, Also built, How I work, Contact). GSAP ScrollTrigger and Lenis drive the scroll, and SplitText handles the titles, which take turns so two headlines never overlap.

### Interaction

- The cursor acts as a predator: a moving cursor scatters the flock, and the written name ripples where it passes.
- On phones, the flock can be steered by tilting the device after one tap, because iOS asks for motion permission on a user gesture.
- Hovering the email address gathers a band of birds around it. Copying it makes the band burst outward.
- During the opening, any key, the mouse wheel, a touch or the **Skip intro** button jumps straight to the written name. **Replay intro** in the footer plays the opening again.

### Performance

A frame governor watches real frame times. If the smoothed frame time stays above 20 ms for a full second, it drops the bird count one tier (240k, 150k, 90k, 60k, 40k, 15k). It never climbs back during a visit, so the count cannot oscillate. Phones start at 60,000 birds. The name also scales each bird's loop and brightness to the letter size and the live bird count, so the letters stay sharp on a phone.

<div align="center">
<img src="docs/media/phone.jpg" alt="The written name on a phone" width="260">
<br><sub>The same opening on a 390 px wide phone.</sub>
</div>

## Accessibility and fallbacks

- **Reduced motion.** With `prefers-reduced-motion` on, nothing is scrubbed to the scroll. The page scrolls as a normal document, and formations change with a fade.
- **No usable GPU.** The page loads as a plain, fully readable document from the first paint.
- **Screen readers.** Every heading, project description and link stays in the DOM as real text. The canvas is decorative.
- **Keyboard.** The intro gate, Skip intro, project links, the email and Replay intro are all reachable and have visible focus.

## Tech stack

| Area | Tools |
| --- | --- |
| Rendering | [three.js](https://threejs.org) r187: `WebGPURenderer`, TSL node materials and compute, WebGL 2 fallback |
| Scroll and motion | [GSAP](https://gsap.com) 3.15 (ScrollTrigger, SplitText), [Lenis](https://lenis.darkroom.engineering) 1.3 |
| Language and build | TypeScript 7 (strict), [Vite](https://vite.dev) 8 |
| Type | Noto Serif Display and Archivo, both under the SIL Open Font License 1.1 |
| Hosting | [Vercel](https://vercel.com) |

## Getting started

**Requirements:** Node.js 20.19 or later. For the full effect, use a browser with WebGPU, such as a recent Chrome or Edge; other browsers use the WebGL 2 path.

```bash
git clone https://github.com/yug0973/yug-brahmbhatt-portfolio.git
cd yug-brahmbhatt-portfolio
npm install
npm run dev
```

The dev server runs at http://localhost:5173.

| Script | What it does |
| --- | --- |
| `npm run dev` | Starts the Vite dev server |
| `npm run build` | Type-checks, then builds the site into `dist/` |
| `npm run preview` | Serves the built site at http://localhost:4173 |
| `npm run typecheck` | Runs the TypeScript checker only |

## Project structure

```text
src/
├── main.ts          Boot: detect the device, show the gate, load the scene, run the opening
├── core/            Renderer and post-processing, input, scroll, frame governor, palette
├── flock/           Simulation (compute and WebGL 2), neighbour grid, formations, rendering
├── scenes/          Director, opening, the bird-written name, titles, sky titles
├── world/           Sky, stars, cloud decks, hills and the camera path
├── ui/              Gate, folio, contact, and the rest of the page around the canvas
├── audio/           Score and sound effects (currently switched off)
└── styles/          Tokens, base styles and the scroll-film layout
public/
└── fonts/           Self-hosted fonts and their licences
docs/media/          Recordings and stills used in this README
```

## Deployment

The site is a static Vite build hosted on Vercel at **[yug-brahmbhatt-portfolio.vercel.app](https://yug-brahmbhatt-portfolio.vercel.app)**.

```bash
npm run build          # outputs dist/
vercel deploy --prod   # from a folder linked to the Vercel project
```

## Contact

- **Live site:** [yug-brahmbhatt-portfolio.vercel.app](https://yug-brahmbhatt-portfolio.vercel.app) (the contact details are at the end of the scene)
- **GitHub:** [@yug0973](https://github.com/yug0973)
- **LinkedIn:** [Yug Brahmbhatt](https://www.linkedin.com/in/yug-brahmbhatt-b866bb285)

<div align="center">
<sub>Every image and recording in this README is captured from the live site.</sub>
</div>
