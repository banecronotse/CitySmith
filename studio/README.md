# CitySmith Studio

Inspect CityGML 2.0 buildings and CitySmith's CityJSON exports in a local
3D viewer. Studio is a standalone JavaScript app built with Three.js and
Vite. The Python CLI and its dependencies are unchanged.

![220 LOD3 buildings from Belgrade open in Studio](../docs/images/studio.jpg)

*220 LOD3 buildings from Belgrade (CIRC-BOOST project data), a 26 MiB
CityGML 2.0 file cut with `citysmith crop`.*

Studio is experimental and was contributed by
[Adem Koçdoğan](https://github.com/admkcdn) in
[#1](https://github.com/banecronotse/CitySmith/pull/1).

## Run from a checkout

Use Node.js 22.12+ and a WebGL 2 browser. From the repository root run

```sh
cd studio
npm ci
npm run dev
```

Open the local URL printed by Vite. The starting scene is a synthetic
district generated in the browser. Choose **Open model** or drop a file
anywhere on the page. Try [CS1_multiLOD.gml](../tests/lod/CS1_multiLOD.gml)
and its [CityJSON export](../tests/convert/CS1_precision3.city.json).
Use **Viewer help** to load the demo again.

## Explore

- Drag to orbit, right-drag to pan and scroll to zoom. On touch screens,
  drag with one finger or use two fingers to pan and pinch.
- Select an object on the canvas or search by name or ID in the explorer.
  Use the eye buttons to hide or show objects.
- Press **F** to focus, **R** to reset, **O** to orbit, **P** to pan and
  **Esc** to deselect. Switch between solid and wireframe views in the toolbar.
- **Auto LOD** displays each object's highest available level. For models
  with multiple levels, selecting a specific level displays only objects
  with geometry at that level.

## Scope

Files stay in browser memory. Studio has no upload endpoint and never writes
to the input file. The limit is 100 MiB per file. Parsing and preparing the
geometry for all levels run in a dedicated Web Worker. The previous scene
remains available until the new model is ready. Click **Cancel**, press
**Esc** or open another file to stop loading.

Dense models can require substantially more browser memory than the file
size. The XML reader builds a document in memory. Creating scene objects
and uploading buffers to the GPU still happen on the main thread. If a
large delivery runs out of memory, use `citysmith crop` to open a subset.
Use the CLI for conversion, validation and deriving new LODs.

- CityGML support covers Building and BuildingPart polygons at LOD0–3 with
  LinearRing coordinates in `posList` or `pos`, including interior rings and
  same-document polygon references. The reader assumes XYZ unless a 2D
  dimension is given on the list or ring. XML document types are rejected.
- CityJSON support covers Building and BuildingPart objects with MultiSurface,
  CompositeSurface, Solid, MultiSolid or CompositeSolid geometry, including
  quantised vertices. Geometry instances, textures and external references
  are unsupported. Unsupported geometry may be omitted.
- Use projected coordinates with consistent horizontal and vertical units.
  Studio treats X as east, Y as north and Z as up. Height is the displayed
  geometry's Z range in source units. The viewer recentres coordinates for
  rendering and performs no reprojection. Storeys and footprint are demo
  attributes only.

## Check changes

From this directory, run `npm test` for the reader and geometry tests and
`npm run build` to generate the static app in `dist/`. For a manual smoke
test open both example files, switch through LOD0–3, select a building
part and toggle its visibility. Dropping invalid XML should show an error
and keep the previous scene available.
