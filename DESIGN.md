---
name: PDC Live Demo
description: A leader-black, grain-covered 16mm strip that you run, scrub and read frame by frame, with one light-leak orange that exists only while something is live.
colors:
  leader: "#0b0c0e"
  strip: "#101216"
  panel: "#121418"
  panel-raised: "#181b1f"
  cell: "#1d2024"
  line: "#2a2e31"
  line-hover: "#444a50"
  ink: "#c4c8cb"
  muted: "#8d9296"
  faint: "#5d6266"
  emulsion: "#a6abb0"
  light-leak: "#ff8a33"
  light-leak-deep: "#b8501a"
  sepia: "#c8b089"
  fogged: "#e0664f"
  series-sequential: "#a6abb0"
  series-openmp: "#c8b089"
  series-mpi: "#6e8798"
  series-hybrid: "#d8d2c4"
  stock-amber: "oklch(0.80 0.10 85)"
  stock-teal: "oklch(0.76 0.09 195)"
  stock-rose: "oklch(0.72 0.11 15)"
  stock-green: "oklch(0.76 0.10 145)"
  stock-violet: "oklch(0.72 0.10 290)"
  stock-blue: "oklch(0.70 0.09 250)"
  stock-magenta: "oklch(0.72 0.11 340)"
  stock-olive: "oklch(0.78 0.09 112)"
typography:
  display:
    fontFamily: "Big Shoulders Display, Arial Narrow, sans-serif"
    fontSize: "clamp(2.4rem, 4.6vw, 4.1rem)"
    fontWeight: 800
    lineHeight: 0.92
    letterSpacing: "0.01em"
  stat:
    fontFamily: "Big Shoulders Display, Arial Narrow, sans-serif"
    fontSize: "clamp(3.4rem, 7vw, 5.6rem)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "0.01em"
  headline:
    fontFamily: "Big Shoulders Display, Arial Narrow, sans-serif"
    fontSize: "1.7rem"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: "0.05em"
  title:
    fontFamily: "Big Shoulders Display, Arial Narrow, sans-serif"
    fontSize: "1.2rem"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "0.08em"
  body:
    fontFamily: "Barlow, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Barlow Semi Condensed, Barlow, sans-serif"
    fontSize: "0.72rem"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "0.14em"
  mono:
    fontFamily: "Chivo Mono, ui-monospace, Consolas, monospace"
    fontSize: "0.92rem"
    fontWeight: 500
    lineHeight: 1.1
  pencil:
    fontFamily: "Reenie Beanie, cursive"
    fontSize: "1.5rem"
    fontWeight: 400
    lineHeight: 1
rounded:
  xs: "2px"
  sm: "4px"
  md: "5px"
  lg: "6px"
  xl: "8px"
spacing:
  xs: "0.3rem"
  sm: "0.5rem"
  md: "0.75rem"
  lg: "1.25rem"
  xl: "1.75rem"
  page-gutter: "2rem"
components:
  button-run:
    backgroundColor: "{colors.light-leak}"
    textColor: "#1b0d03"
    typography: "{typography.title}"
    rounded: "{rounded.md}"
    height: "2.5rem"
    padding: "0 2.2rem"
  tab-reel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    padding: "1.15rem 1rem 0.55rem"
  tab-reel-active:
    backgroundColor: "{colors.panel-raised}"
    textColor: "{colors.ink}"
  slate:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.xl}"
    padding: "0.9rem 1rem"
  field:
    backgroundColor: "{colors.leader}"
    textColor: "{colors.ink}"
    typography: "{typography.mono}"
    rounded: "{rounded.sm}"
    padding: "0.45rem 0.55rem"
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.xl}"
    padding: "1.1rem 1.25rem 1.25rem"
  lane-button:
    backgroundColor: "{colors.leader}"
    textColor: "{colors.ink}"
    typography: "{typography.mono}"
    rounded: "{rounded.lg}"
    padding: "0.5rem 0.8rem"
---

# Design System: PDC Live Demo

## Overview

**Creative North Star: "The Hand-Processed Strip"**

The page is a length of 16mm film on a dark bench. A leader-black ground carries fine emulsion grain and three hairline scratches; type is stamped in a tall condensed face in emulsion gray; a vertical edge code along the left margin reports real run state. Everything the viewer touches is a segment of the strip: tabs are frames with punched sprocket holes, the controls are a take slate, the matrices sit on a strip with holes top and bottom. The result is a measurement tool that looks like something developed, not a dashboard.

Colour is withheld. Neutrals do almost all the work. Selection and "current" are told in sepia, not orange. Thread identities are muted tints of old tinted stock. The light-leak orange is reserved for what is live: the Run button, the running sweep, the scanner and scatter/gather arrows and active rank-box outlines of the lane model (sepia at rest, orange only while a Run is in flight), the play control, the focus ring, a probed cell, and the leak itself, a ragged, grain-masked bloom that hugs the right edge of the output matrix while playback runs and of the result panel while a result develops, then fades out.

The density is that of a working console: monospace for numbers and controls, condensed caps for names, a handwritten numeral only for frame counts and run numbers in the log.

**Key Characteristics:**
- Near-black tonal layering (leader, strip, panel, raised panel) separated by 1px hairlines, not shadows.
- Orange is live-only; at rest the page carries no orange light.
- Condensed uppercase display, tracked uppercase labels, tabular mono numerals.
- Sprocket holes and the transient edge-hugging leak as the two recurring motifs.
- Chart series are pale and near-neutral, told apart by marker shape, never by hue.
- Grain and scratches sit above everything but never intercept pointer input.

## Colors

A cold, nearly achromatic dark palette with one hot, state-bound accent, a warm sepia for selection, and eight deliberately muted thread tints.

### Primary
- **Light Leak** (#ff8a33): live state only. Run and play button gradient, running sweep line, and, only while playback runs, the current phase-bar segment fill and the outline of a rank card that is sending or receiving (sepia otherwise), plus the probe ring, progress-head glow, the "developing" state label, the leak bloom, focus outline, caret, scrub accent. Its deeper stop **Light Leak Deep** (#b8501a) starts the button gradient; the far end is a hand-set #ffb472, and the leak core is #ffe3bd.

### Secondary
- **Sepia** (#c8b089): selection and "current". Active reel tab border, the current column of the variant strip-table (9% tint and underline), the pressed speed segment (20% mix).
- **Series tints** for the four variants, in the chart and legend only: **Sequential Emulsion** (#a6abb0), **OpenMP Sepia** (#c8b089), **MPI Steel** (#6e8798), **Hybrid Bone** (#d8d2c4). They are pale and close in chroma; circle, square, triangle and diamond markers carry the identity.

### Tertiary
- **Fogged** (#e0664f): errors only (status message, failed result panel and state, failed log row).

### Neutral
- **Leader Black** (#0b0c0e): page ground, top bar, inset fields, lane and matrix wells.
- **Strip Black** (#101216): the film strips behind the matrices and the variant table.
- **Panel** (#121418) and **Raised Panel** (#181b1f): cards, slate, active tab, inline code.
- **Cell** (#1d2024): empty matrix and lane cells.
- **Line** (#2a2e31): every border and table rule. **Line Hover** (#444a50): hover borders, the dashed root box, the variant table head rule.
- **Ink** (#c4c8cb), **Muted** (#8d9296), **Faint** (#5d6266), **Emulsion** (#a6abb0): body text, secondary text, edge code and operators, headings and stamped names.
- **Thread stocks** (stock-amber through stock-olive, OKLCH lightness 0.70-0.80, chroma 0.09-0.11): one per thread, assigned by index; the cell fill is mixed from the stock into Cell by progress.

### Named Rules
**The Live-Only Rule.** Light Leak marks what is running or developing, plus the Run control and focus. At rest, no surface glows orange; selection is sepia. The explorer follows it for all four variants: phase-bar segments and live rank-card outlines are sepia at rest and turn orange only while the stage carries `.playing`.
**The Marker, Not Hue Rule.** Chart series differ by marker shape and label; their colours stay pale and neutral so they never collide with thread tints or the accent.
**The Muted Stock Rule.** Thread colours stay between lightness 0.70 and 0.80 and chroma 0.09 to 0.11; none may out-shout Light Leak.

## Typography

**Display Font:** Big Shoulders Display (Arial Narrow, sans-serif)
**Body Font:** Barlow (Segoe UI, sans-serif)
**Label Font:** Barlow Semi Condensed (Barlow)
**Mono Font:** Chivo Mono (ui-monospace, Consolas)
**Hand Font:** Reenie Beanie (cursive)

**Character:** A stamped-slate display face over a plain, readable grotesque, with mono for measured values and one pencil hand reserved for numerals. All fonts are self-hosted woff2.

### Hierarchy
- **Display** (800, clamp(2.4rem, 4.6vw, 4.1rem), 0.92, uppercase): the reel h1, balanced wrap.
- **Stat** (800, clamp(3.4rem, 7vw, 5.6rem), 1, tabular numerals): the result figure, which leads the result panel (the speedup).
- **Headline** (800, 1.7rem, 1.05, 0.05em, uppercase): every h2 section heading, in Emulsion.
- **Title** (800, 1.2-1.5rem, 1, 0.06-0.08em, uppercase): tab names, variant table column heads (1.5rem), brand, matrix captions, Run button (1.15rem, 0.2em).
- **Body** (400, 1rem, 1.5): sub-headline capped at 46ch; prose capped at 72ch, 0.8-0.95rem in Muted.
- **Label** (600, 0.66-0.85rem, 0.1-0.2em tracking, uppercase): slate labels, table heads, variant row heads, legend, state label.
- **Mono** (400-500, 0.7-0.95rem): field values, status, run table, lane readouts, edge code (0.28em tracking), code blocks.
- **Pencil** (400, 1.5-1.9rem): run numbers in the log's first column and the frame counter only.

### Named Rules
**The Pencil Is for Numerals Rule.** Reenie Beanie appears only on counted frame or run numbers, never on prose or labels.
**The Tabular Rule.** Every measured number uses tabular numerals.

## Layout

A single centred column, max-width 1240px, side padding 2rem (1rem under 980px). The top bar is a three-column grid (brand, centred tabs, hardware readout) with an opaque Leader Black fill that sticks at the top and goes static and single-column under 980px. The hero is a two-column grid (equal columns, 2rem gap, bottom-aligned) that collapses under 980px. The slate is a three-column grid (two under 680px). Panels use 1.1-1.25rem padding and 1.5rem bottom margin. The variant comparison is a strip-table: one row per property, one column per variant, fixed layout, the current variant's column tinted sepia; it scrolls inside its strip at a 36rem minimum under 680px. The three-matrix strip is a 5-track grid (matrix, operator, matrix, operator, matrix); under 680px it becomes a horizontal scroll-snap strip (x mandatory, centred snap, scrollbar hidden, operators hidden) with each matrix about 82% of the strip width, and the transport sticks to the bottom of its panel below it. The run log is a chart (speedup against workers, with an ideal line) above a mono table. A fixed vertical edge code sits in the left margin and is hidden under 1360px.

## Elevation & Depth

The system is flat with tonal layering: Leader Black wells inside Panel cards inside a lightly radial-lit ground, divided by 1px Line borders. There are no drop shadows. Depth and aliveness come from the light leak: an edge-hugging radial bloom (core #ffe3bd through Light Leak to transparent, 72% of the width, masked by leak-mask.svg for a ragged grainy edge) over the output matrix while playing and the result panel while it develops, fading in and out over 0.7s. Panels also carry a faint pointer-following lamp (280px radial at 6% orange), a carried-over detail rather than a rule. Inset 1.5px rings mark hot matrix cells and the probe cell.

### Named Rules
**The Bloom, Not Shadow Rule.** A frame lifts by receiving orange light from its right edge, never by casting a shadow, and only while live.
**The Grain-Never-Blocks Rule.** Grain and scratch overlays are fixed, pointer-transparent and sit at 16% opacity or less.

## Shapes

Soft but small: 2px for cells and tracks, 4px for fields, 5px for buttons and tabs, 6px for lanes and strips, 8px for panels and the slate. Thread chips are circles. Sprocket holes are rounded slots (34x18 repeat, 18x11 slot, 3.5px radius) punched top and bottom into film strips and the matrix strip; tabs use a smaller 26x14 repeat. Holes tile with `space no-repeat`, so they are spaced evenly and never clipped at the strip ends. The Run button carries two punched circles at its ends. A dashed 1px Line Hover marks the root box only. Chart markers are circle, square, triangle, diamond.

## Components

### Buttons
- **Run:** the one primary. 2.5rem tall, 5px radius, Display caps at 0.2em tracking, text #1b0d03 on a 95deg gradient from Light Leak Deep through Light Leak to #ffb472, punched holes at both ends. Hover brightens 10%; active drops 1px; disabled desaturates and shows a progress cursor.
- **Transport / icon:** 2.4rem square, Leader Black fill, Line border, 5px radius; hover border lightens. Play uses the Run gradient at 3.2rem wide.
- **Speed toggle:** a joined segmented group; the pressed segment mixes 20% Sepia into Leader Black.

### Tabs (reels)
Strip-segment tabs: 8.5rem minimum, Panel fill, Line border, 5px radius, sprocket holes along the top edge, name in Title and a Label subline. Active: sepia border and Raised Panel fill, name lifts to a warm off-white. No orange.

### Cards / Containers
Panel fill, 1px Line border, 8px radius. The `lit` treatment adds the faint pointer lamp. The result panel gains the live leak while developing and a Fogged border on error.

### Inputs / Fields
Selects and number inputs are themed to match: Leader Black fill, Line border, 4px radius, Mono 0.92rem; selects use a custom muted chevron and no native arrow, number inputs hide their spin buttons. Hover border Line Hover; focus is a 2px Light Leak outline offset 2px (shared by buttons, inputs, selects and summaries).

### Variant strip-table
The four variants side by side on a Strip Black strip: Title-face column heads, Label row heads, Body cells on Line rules, a 2px Line Hover rule under the head. The current variant's column takes a sepia tint and underline.

### Thread lanes (signature)
Full-width buttons showing a coloured thread chip, row range, a segmented progress track (6px on, 2px off, masked) and status. Pressed lanes take the thread colour as border and a 10% tint; unselected lanes dim to 50%. While playing, unfinished tracks carry a small orange head glow.

### Phase bar and rank cards (MPI, Hybrid)
A row of segments (Scatterv, Bcast, Compute, Gatherv) whose widths are the phase lengths: a labelled model at rest, the measured comm/compute split after a Run. Below the transport, one card per rank on Strip Black holds that rank's private memory (A_local and C_local mini-grids, a dashed B-copy box that turns solid once broadcast) above its thread lanes. Threads are coloured by global index (R1 T0 is the fifth stock with four threads per rank), never by per-rank tid. Rows of root's C not yet gathered are drawn at 45% opacity.

### Matrix grids (signature)
16x16 grids with 1px gaps; each cell is its thread's stock mixed into Cell by progress; hot cells get an inset #f1ece4 ring; probe cells get an inset Light Leak ring.

### Result panel and run log
The result leads with the speedup in Stat size and Emulsion, then a muted mono line of measured values; the state label is Ink at rest and Light Leak while developing. The log pairs a speedup-vs-workers chart (ideal line, marker-coded series dodged sideways by a few pixels (OpenMP -6, Hybrid +6, others 0) so equal speedups stay distinguishable, marker legend) with a mono table using Line rules, tabular numerals, pencil run numbers and Fogged error rows.

## Do's and Don'ts

### Do:
- **Do** keep Light Leak for live states, the Run control and focus; use Sepia for selected or current.
- **Do** separate surfaces with a 1px Line border and a step in the dark ramp.
- **Do** set measured numbers in Mono or Display with tabular numerals.
- **Do** punch sprocket holes into any new strip segment.
- **Do** tell chart series apart by marker shape and label, in pale near-neutral tints, and dodge them sideways when values coincide.
- **Do** tile sprocket holes with `space no-repeat` so none is cut off.
- **Do** colour a thread by its stock token and reuse the same index everywhere.
- **Do** keep keyboard focus visible with the 2px Light Leak outline and honour reduced motion.

### Don't:
- **Don't** add drop shadows or hard offset shadows; use the live leak.
- **Don't** leave any orange bloom visible at rest.
- **Don't** introduce a second accent, give chart series distinct hues, or saturate the thread stocks.
- **Don't** use Reenie Beanie for prose, labels or headings.
- **Don't** let the grain or scratch layers receive pointer events.
- **Don't** present the animated model as measurement; the Run result is the only measured value.

## Not canonized

Build drift, recorded but not part of the system: one-off literals bypass tokens (#3a3f44 scrollbar thumb, #5a6066 transport hover, #23272b track dashes, #ece3d6 active-name off-white, #f1ece4 hot-cell ring, #1b0d03 button ink, #ffb472 and #ffe3bd gradient stops), and the faint 6% orange pointer lamp on `lit` panels is a known exception to the Live-Only Rule (a pointer-hover cue, not a state); do not extend it to other surfaces. Uppercase tracked labels are the world's stamped-slate vocabulary here, not a kicker pattern to extend above headings.
