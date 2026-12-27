# Third-party assets

Every asset that ships with the game and was not made for this project is listed here with its source and licence. Only free-licensed assets that allow commercial use are allowed. Photos are listed separately in `apps/web/public/img/CREDITS.md`.

## 3D models

| File | Used for | Title and author | Licence | Source |
| --- | --- | --- | --- | --- |
| `apps/web/public/models/narrowbody.glb` (193 KB, 11.3k triangles) | A320neo 3D view | "Airplane" by Poly by Google | CC-BY 3.0 (https://creativecommons.org/licenses/by/3.0/) | https://poly.pizza/m/a3XrQkLNna9 |

Notes:
- The model is a generic low-poly twin-engine narrowbody with A320-like proportions. It is not an exact A320neo, and the 3D view says so.
- It is a single mesh. The clickable parts are invisible boxes defined in `apps/web/src/three/specs/a320neo.json`, not named parts of the model.
- The credit is shown in the 3D view and in Company Settings, "3D model credits".
- Downloaded unchanged (generator obj2gltf, published 21 Oct 2017).
