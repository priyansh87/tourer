# Manali Tourer

A browser-based 3D mountain driving and rally game set on a 2.2 km ascent through Manali (Beas Gorge → Deodar Forest → Waterfall Hairpins → Alpine Snowline Summit), built with **TypeScript (strict)**, **Vite**, **Three.js (WebGL2)**, and a custom **120 Hz** vehicle physics engine.

## Features
- **Single-stage Manali ascent** (`SS1: Solang Hairpins`) with curved asphalt, weathered markings, gravel shoulders, red/white guard rails, BRO road signs, Tibetan prayer flags, and an overcast rainy forest atmosphere with `EffectComposer` + ACES Filmic tone mapping + selective tail-light bloom.
- **2024 Aston Martin DB12** GLB model optimized with `gltf-transform` & Meshopt compression (`public/models/car.glb`), true-center spinning wheels, steering front wheels & calipers, PBR clearcoat paint, transparent reflective glass, and brake-reactive tail lights.
- **Two modes:** *Special Stage* (3-2-1 countdown, sector splits, `localStorage` Personal Best Time Card) and *Scenic Tourer* (free drive).
- **Procedural Web Audio** engine, turbo spool, blow-off valve, tyre scrub, wind, and horn.

## Controls
- `WASD` / `Arrow Keys`: Throttle, brake/reverse, steer (Gamepad analog supported)
- `Space`: Handbrake
- `C`: Cycle camera (`Chase` → `Hood` → `Cockpit`)
- `R`: Reset car to road
- `L`: Toggle headlights · `H`: Horn · `M`: Mute · `Esc`: Pause / Menu
- Title screen inspection: `1` Orbit · `2` Side · `3` Rear · `4` Rear 3/4 · `5` Front · `6` Top · `V` Wireframe

## Development
```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # tsc --noEmit && vite build
```

## Credits & License
- **Car Models:**
  - This work is based on ["2024 Aston Martin DB12"](https://sketchfab.com/3d-models/2024-aston-martin-db12-8c4ca9512b5344b394df814642be2f3d) by [Ddiaz Design](https://sketchfab.com/ddiaz-design) licensed under [CC BY-NC-SA 4.0](http://creativecommons.org/licenses/by-nc-sa/4.0/).
  - Secondary car: "Porsche 911 GT3 RS Weissach" (`public/models/porsche-gt3rs.glb`, textures converted to WebP, dense interior/grille meshes simplified, Meshopt compressed).
  - **Modifications:** Optimized with `gltf-transform` / Meshopt compression, materials tuned for WebGL2 clearcoat reflections, live paint repainting, rotating steering wheels, digital instrument clusters, and brake-reactive tail lights.
  - **Disclaimer:** Modified for Manali Tourer. Non-commercial fan project, not affiliated with or endorsed by Aston Martin or Porsche.
- **Gas Station Model:** This work is based on ["Abandoned Gas Station"](https://sketchfab.com/3d-models/abandoned-gas-station-723841490e264be39b2e3ca8e0a1df87) by [Mondels](https://sketchfab.com/IdkCallMeJunia) licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
  - **Modifications:** Square earth base & built-in road removed, textures compressed to WebP (1024/512), Meshopt compressed, rescaled to vehicle height, fitted with bilingual Hindi/English Manali signage, canopy rain drips, flickering fluorescent tube light, and warm forecourt lamp.
- **Forecourt Concrete Scan:** This work uses textures derived from ["Printed concrete floor with moss - Scan"](https://sketchfab.com/3d-models/printed-concrete-floor-with-moss-scan-bef9dd469c3a4ca1a3fbce05b6698632) by [Tijerín Art Studio](https://sketchfab.com/tijerin_art) licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
  - **Modifications:** Cropped to remove atlas margins, made seamlessly tileable at 1024×1024 WebP, and paired with a derived matte roughness map (`~0.80`) used as flush mossy patches.
- **Road & Forecourt Asphalt:** ["Asphalt 02"](https://polyhaven.com/a/asphalt_02) from [Poly Haven](https://polyhaven.com/) licensed under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (2K diffuse, OpenGL normal, and roughness converted to WebP with dual-offset anti-tiling, lane markings, tyre tracks, and puddle shader).
