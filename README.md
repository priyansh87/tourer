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
- **Car Model:** This work is based on ["2024 Aston Martin DB12"](https://sketchfab.com/3d-models/2024-aston-martin-db12-8c4ca9512b5344b394df814642be2f3d) by [Ddiaz Design](https://sketchfab.com/ddiaz-design) licensed under [CC BY-NC-SA 4.0](http://creativecommons.org/licenses/by-nc-sa/4.0/).
- **Modifications:** Optimized with `gltf-transform` / Meshopt compression, engine & interior meshes simplified under 200k triangles, brand badges and manufacturer plates removed, materials tuned for WebGL2 clearcoat reflections and brake-reactive tail lights.
- **Disclaimer:** Modified for Manali Tourer. Non-commercial fan project, not affiliated with or endorsed by Aston Martin.
