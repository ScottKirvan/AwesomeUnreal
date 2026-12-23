# Awesome Universe Guide

Awesome Universe (`/network/`) is an interactive 3D/2D starfield of Unreal Engine plugins, maintainers, and contributors. Every setting in the **⚙ Visuals** drawer is saved locally in your browser so you can experiment freely, and you can type **any number** (even outside a slider's range, or negative) directly into the number boxes above the sliders.

---

## Navigation & Toolbar

- **3D / 2D**: Switches between the spinning 3D spiral disk and a flat 2D layout.
- **Mouse**: Drag to orbit (3D) or pan (2D); `Shift + drag` to pan in 3D; scroll wheel to zoom; **click** a star to focus its N-hop neighborhood and open the corner preview card (click **Open ↗** in the card to visit its page, or click empty space / `Esc` to exit).
- **Touch (Mobile)**: 1-finger drag to orbit/pan; **2-finger pinch** to zoom.
- **`−` / `Reset` / `Fit` / `+`**: Zoom out, reset camera to default, **Fit** (auto-zoom to frame all visible/matched stars), and zoom in.
- **Eyeball (Zen Mode)**: Hides all dialogs, sidebars, and other buttons so only the universe and the closed-eye button remain.

---

## Presets

Presets are quick-start combinations of the controls below. Clicking one sets those knobs, and you can keep tweaking from there (settings save automatically in your browser).

| Preset | What it shows |
| :--- | :--- |
| **Telescope** *(Default)* | Astronomy-inspired starlight with subtle diffraction spikes, twinkling, and role/category colors. |
| **Nebula** | Enables **Louvain Clusters**, **Group by Cluster**, **Nebula Clouds**, and **Cluster Labels** to reveal community constellations. |
| **Cooling Hubs** | Sizes & glows by **Network Reach** while coloring by **Recency** — huge cool/slate stars highlight well-connected hubs that haven't been updated in a long time. |
| **Network Reach** | Sizes & glows by **Network Reach** and colors by **Spectral Families** to spotlight structural ecosystem hubs. |
| **Minimal** | Uniform star sizes, low glow, minimal spikes, and faint links for a clean structural overview. |

---

## Metric Encodings (`Size by`, `Color by`, `Glow by`)

### `Size by` (Star Radius)
- **Connections**: Total links connected to the star (how many contributors/plugins it touches).
- **Network Reach**: Graph centrality (how deeply connected a star's neighborhood is across the ecosystem — especially meaningful for developers who contribute across multiple active plugins).
- **Stars / Weight**: GitHub star count (for plugins) or contribution weight (for developers).
- **Uniform**: All stars render at the same base size.

### `Color by` (Star Color & Legend)
> **Note:** `Color by` only changes star colors (and updates the legend); it does not move stars around.

- **Spectral Families (AutoQA)**: Astronomy-inspired palettes by role and AutoQA verification (cyan/blue **Members**, gold/amber **Maintainers**, mint/teal **Contributors**, violet/magenta **Plugins** with `.uplugin`, sky-blue generic **Resources**, and coral-red **Archived** repos).
- **Louvain Clusters**: Colors stars by structural communities discovered automatically from the link graph (tightly interconnected devs + plugins share a color).
- **Recency (Activity)**: Colors plugins by how recently they were pushed (`<30d` cyan → `<4m` emerald → `<1y` gold → `<2y` amber → `>2y` cool slate).
- **UE Version**: Maps the full spectrum of Unreal Engine versions across a heatmap (indigo for oldest 4.x → cyan → emerald → gold → orange → hot crimson for the latest 5.9). Developers and unversioned resources inherit the color of their highest supported connected UE version.

### `Glow by` (Halo Brightness)
- **Focus / Hover**: Stars brighten when hovered or connected to a hovered star (3-hop focus ripple).
- **Network Reach / Stars / Connections**: Makes high-ranking stars shine brighter at all times.

---

## Overlays (Highlighting & Filtering)

Overlays keep the full universe visible while dimming non-matching stars into the outer grayscale halo:

- **None**: Normal display.
- **Bridge Nodes**: Highlights developers/nodes that connect **2 or more** separate Louvain clusters.
- **Orphans (0 links)**: Highlights truly unlinked entries with zero connections.
- **Archived**: Highlights GitHub repositories marked as archived.
- **Flagged / EULA**: Highlights plugins flagged in `/review/` (external services, commercial dependencies, or royalty EULAs).

---

## Modes & Toggles

- **Louvain Nebula Clouds**: Draws soft, translucent colored nebula glows behind each Louvain community.
- **Cluster Labels**: Displays the auto-generated community name (based on the cluster's dominant category) at each cluster's center.
- **Group by Cluster**: Turns on spatial cluster gravity so Louvain communities physically separate into distinct constellations. Unchecking it relaxes everything back into the unified spiral galaxy.
- **Explore Mode (Fly-to)**: Clicking a star smoothly flies the camera to center on it and opens its side preview card instead of navigating away.
- **Side Preview Pane**: Clicking a star opens a slide-over summary card (`Focus N-hop`, `Fly To`, `Open ↗`) without leaving Awesome Universe.
- **Session Trail**: Draws a glowing dashed path connecting the stars you've flown to during your session.
- **Timeline Playback**: Shows a bottom play/scrub bar (`YYYY-MM`) using repository creation dates so you can watch the ecosystem grow chronologically.

---

## Sliders & Uncapped Number Inputs

Every slider has an editable number box above it — click the number and type any value you want (even outside the slider's min/max):

- **Focus Hops (dbl-click)**: How many link hops (`1–4` default, up to `20`) stay lit when you double-click a star in Focus Mode.
- **Nebula Opacity**: Brightness of the Louvain Nebula Clouds.
- **Star Scale**: Global multiplier on star size.
- **Glow Intensity**: Brightness and spread of each star's optical halo.
- **Diffraction Spikes**: Length and brightness of the 4-point telescope crosshairs on the brightest/focused stars.
- **Twinkle**: Amplitude of the subtle multi-wave starlight shimmer (`0` disables twinkling).
- **Edge Opacity**: Visibility of connection lines between stars (`0` hides lines).
- **Orbit Spin**: Auto-rotation speed when idle in 3D (`0` stops rotation; negative values spin in reverse).
- **Repulsion**: How strongly stars push each other apart in the physics simulation.
- **Center Gravity**: How strongly matched stars pull toward the center of the galaxy.

### Header Actions
- **PNG**: Downloads a snapshot of the current canvas (`awesome-universe.png`).
