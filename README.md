# Pocketling

![Pocketling](public/og.jpg)

**[Play it here](https://kevintngo.github.io/pocketling/)**

Pocketling is a little keychain toy that lives in your browser. It is drawn to look like a photograph of a real plastic toy hanging in front of a sheet of peach paper: a glossy teal shell, a cream bezel, three rubber keys and a steel ball chain. On its small screen lives a Tumblenub, a round red monster with two mustard horns, drawn in 3D and cel shaded. It gets hungry, bored and tired in real time, and it is up to you to look after it. There is no text and no menu anywhere: everything is said by the toy and the creature.

It is made first for a phone, upright or sideways, and works just as well with a mouse and keyboard.

## Looking after it

The first time you open it, the screen shows an egg. Tap the screen or press a key to knock on it; it cracks a little each time and hatches on the third knock, or by itself after about twelve seconds.

Each key has a small drawing on it that says what it does.

| Key | Drawing | What it does |
| --- | --- | --- |
| Left, coral | A berry | Drops a berry in. The creature waddles over and eats it in three bites, or shakes its head if it is full. |
| Middle, mustard | A beach ball | Throws a ball in. The creature chases it and headbutts it, unless it is too tired to play. |
| Right, grape | A crescent moon | The light. Off, and it settles down and sleeps; on, and it wakes with a stretch. |

Touching the screen is touching the creature. It follows your finger with its eyes, and if you hold your finger on the mound it comes over. A tap on it gets a little boop, and a rub makes it squish, blush and close its eyes happily.

Drag anywhere else to turn the toy in your hand, all the way round to see the back. Let go and it eases back to face you. Spin it too fast and the creature gets dizzy.

Its food runs from full to empty in about five hours, its joy in about six and its energy in about six and a half, and sleeping with the light off restores its energy. Everything is saved in the browser with the time, so it is hungrier when you come back (time away counts up to two days), and glad to see you. Its mood shows in how it stands: bouncing with its horns up when it is happy, slumped and looking at its tummy when it is hungry, swaying with heavy lids when it is tired, and sitting turned away when it has been left alone too long.

## Controls

| | Keys | Screen | Turning the toy |
| --- | --- | --- | --- |
| Touch | Press a key | Tap, hold or rub the screen | Drag anywhere else |
| Mouse | Click a key | Click, hold or rub the screen | Drag anywhere else; the toy also leans toward the pointer |
| Keyboard | A, S and D, or 1, 2 and 3 | | |

Sound starts with the first touch or key: the tick of the rubber keys and the creature's piezo chirps. Where the phone allows it, a key press also gives a short vibration. If your system asks for reduced motion, the toy stops its gentle idle sway.

## Running it

You need Node 20.19 or newer.

| Command | What it does |
| --- | --- |
| `npm install` | Installs the dependencies, once. |
| `npm run dev` | Starts a local server with live reload. |
| `npm run build` | Type-checks and writes the finished site to `dist/`. It uses relative paths, so it can be served from any folder. |
| `npm run build:device` | Rebuilds the toy's model, `public/assets/pocketling.glb`, from its shape description. |

Every push to `main` is built and published to GitHub Pages by `.github/workflows/pages.yml`.

## How it is built

The toy is not modelled by hand. `tools/device/shape.mjs` describes every part (the front and back shells, the bezel, the keys, the screws, the battery door and so on) as a signed distance function in centimetres: rounded squircle bodies joined with smooth unions, fillets and grooves, so every edge has a true round. `npm run build:device` meshes each part in its own worker thread with surface nets, projects the vertices exactly onto the surface, takes the normals from the distance field rather than the triangles, simplifies the mesh with meshoptimizer while keeping the tight rounds dense, and bakes ambient occlusion and edge curvature from the whole assembly into the vertices. The result is one compressed glTF file of about 2 MB.

In the browser, three.js draws the toy as a product photograph. The lighting is a studio built in code from soft boxes. The materials add a clear coat with the faintest orange peel, a fine spark-eroded grain on the back, moulded silicone keys with ink-filled drawings, and light signs of use: fingerprints, hair-fine scratches, dust and brighter worn edges. The paper sweep catches one soft shadow, the ball chain is simulated and never passes through the shell, and the picture is finished with bloom, filmic tone mapping, a soft vignette and fine grain. The screen is drawn as a real LCD, with red, green and blue stripes up close that fade into a smooth picture at a distance so it never shimmers.

The creature is a signed-distance scene raymarched in a fragment shader and cel shaded: two flat tones per colour, a hard ground shadow, a bold outer contour and finer inner lines, drawn into a 480 by 480 picture that the LCD shows as 240 by 240 cells. It is posed twelve times a second, with squash and stretch in every move. The scene is only redrawn when something has changed, and the toy steps its quality down by itself if frames run long.

| Path | What is in it |
| --- | --- |
| `src/main.ts` | Starts the toy, loads its model and puts the creature on its screen. |
| `src/contract.ts` | The seam between the two halves: what the toy and the creature say to each other. |
| `src/device/` | The toy: the renderer and frame loop, input and framing (`device.ts`), how it turns in the hand (`rig.ts`), the studio lights, materials and shader helpers, the paper backdrop, the LCD, the post-processing, the chain and the key sounds. |
| `src/pet/` | The creature: its picture (`shaders.ts`, `view.ts`, `world.ts`), its behaviour (`brain.ts`, `pose.ts`), the care rules and the save (`care.ts`) and its voice (`voice.ts`). |
| `tools/device/` | The model builder: the shape (`shape.mjs`), the mesher, the per-part worker and the glTF writer (`build.mjs`). |
| `public/` | The built model, the icons and the sharing picture. |

The brief the project was made from is in [PROMPT.md](PROMPT.md).

## Credits

| Library | Used for | Licence |
| --- | --- | --- |
| [three.js](https://threejs.org/) | Rendering, and loading and decoding the model | MIT |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) | Simplifying and compressing the model at build time | MIT |

## Licence

MIT, see [LICENSE](LICENSE).
