# Clay Skate Swappable GLB Assets

Every model in this folder is loaded dynamically at runtime via Three.js `GLTFLoader`.
Replace any `.glb` file below with your own model and refresh the browser (`http://localhost:3000`).

## Folder Layout
- `vehicles/sedan.glb` — Sedan (`1.8m × 4.0m`)
- `vehicles/taxi.glb` — City Taxi (`1.8m × 4.0m`)
- `vehicles/van.glb` — Delivery Van (`1.9m × 4.4m`)
- `vehicles/bus.glb` — Metro Bus (`2.3m × 8.0m`)
- `vehicles/tuktuk.glb` — Tuk-Tuk (`1.4m × 2.6m`)
- `vehicles/police.glb` — Police Cruiser (`1.85m × 4.2m`)
- `vehicles/train_car.glb` — Skytrain Car (`2.3m × 11.0m`)
- `characters/player.glb` — Player Character (includes named rig nodes `body`, `torso`, `head`, `legL`, `legR`, `shinL`, `shinR`, `armL`, `armR`, `foreL`, `foreR`, `pack`, `eyeL`, `eyeR`, `browL`, `browR`, `mouth`, `mouthO`; any custom `.glb` without those names also works automatically!)
- `characters/pedestrian.glb` — City Pedestrians
- `props/skateboard.glb` — Player Skateboard
- `props/golden_wheel.glb` — Collectible Golden Wheel

## Orientation & Scale Conventions
- **Forward**: `+Z`
- **Up**: `+Y`
- **Ground**: Base/wheels resting at `y = 0`
- **Scale**: `1 unit = 1 meter`

## Commands
- `npm run export-assets` — Regenerate all default `.glb` files
- `npm run build` — Rebuild `clay-skate.html`
- `npm start` — Start local server at `http://localhost:3000` (required so the browser can fetch `.glb` files without `file://` CORS restrictions)
