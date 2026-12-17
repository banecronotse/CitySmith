# Methodology

How each CitySmith command works on the data, step by step. The README
says what the tool does; [DESIGN.md](DESIGN.md) says why it is built this way.

## Which LOD is my data?

CitySmith reads whichever detail level a building actually has and derives
downward from there, it never invents detail that isn't in the source:

- **Your data is LOD3** (rare, most public building datasets never reach this
  detail): the full pipeline applies. `lod` derives a clean LOD2 by filling
  window/door holes, plus LOD1 and LOD0; `semantics` fills in missing ids and
  attributes.
- **Your data is LOD2** (the overwhelming majority of real-world CityGML,
  national and municipal LOD2 datasets alone cover tens of millions of
  buildings worldwide, while public LOD3 data is still far rarer):
  `lod` still derives LOD1 and LOD0 from it directly, since both only need
  the Ground/Roof surface heights LOD2 already has. `semantics` needs LOD3
  specifically (its rulebook targets LOD3 installations), so it won't do
  anything useful on LOD2-only input.
- **You ask for LOD3 from LOD2 (or LOD1) data**: not supported, and it never
  will be by derivation. Windows, doors and roof structure that were never
  captured cannot be reconstructed from a simpler model, that would be
  fabrication, not enhancement. Producing LOD3 needs a source with that detail
  (photogrammetry, facade surveys) in the first place.

`citysmith lod` reports exactly what it found and did with it, "sourced from
LOD3: X, from LOD2: Y, no usable source: Z", so this is never silent.

## Which export style is my data?

LOD level isn't the only thing that varies. CityGML also allows more than one
valid way to encode a building's shell, and different tools produce different
ones. CitySmith detects the encoding structurally, never by guessing the
authoring tool from a filename, and supports two of them, verified against
real data from different pipelines:

- **`solid`**: an aggregating `gml:Solid` ties the shell's polygons together
  (the common CityGRID/3DCityDB style).
- **`surfaces`**: no aggregating solid; each boundary surface carries its own
  geometry directly (seen from SketchUp-modelled, FME-workbench-exported
  data, which doesn't always construct a closed solid). Everything works the
  same as `solid` except watertightness can't be assumed, since the source
  never claimed to be a closed shell in the first place.

A third case, **`unclassified`**, a flat bag of polygons with no wall/roof/
ground distinction at all, is detected but genuinely can't be processed:
there's no way to know which polygon is the ground without that distinction.
Not a bug, just not enough information in the source data.

CityGRID® is a registered trademark of UVM Systems GmbH
([uvmsystems.com](https://www.uvmsystems.com/)). CitySmith is not affiliated
with or endorsed by UVM Systems; "CityGRID" is used here only to name the
CityGML export convention their software produces, which CitySmith reads.

Run `citysmith inspect your_file.gml` before a real run on unfamiliar data to
see exactly which pattern it found, per feature, and what each capability
will and won't be able to do with it, without writing anything:

```bash
citysmith inspect your_file.gml
```

## LOD3 to LOD2

For every building and building part that owns an `lod3Solid`, CitySmith:

- reuses the roof and ground faces,
- rebuilds each wall with its window and door holes filled,
- omits facade openings and roof superstructures from the LOD2,
- writes standards-compliant `lod2` boundary surfaces and an `lod2Solid`,
- keeps the source untouched (or, with `--lower-only`, strips it for a
  LOD2-only file),
- gives every new element a reproducible id, so re-runs are byte-identical.

Requesting LOD2 on data that's already LOD2 (or lower) has nothing to derive,
there are no holes or installations left to remove, so it's reported as
"already present," not silently re-run or duplicated.

## LOD1: how the block height is chosen

LOD1 is a single prism: the footprint (from either an LOD3 or LOD2 source's
ground surface), extruded from a base height up to a top height, per the
[SIG3D Modeling Guide for 3D
Objects, Part 2](https://files.sig3d.org/file/ag-qualitaet/201311_SIG3D_Modeling_Guide_for_3D_Objects_Part_2.pdf),
section 2.1: "exactly one prismatic extrusion solid" per building or building
part. The base is the lowest point of the ground surface (**Min. Relief
Height** in the guide's own vocabulary, section 2.4 "Heights"). The top height
is chosen with `--lod1-height`, using the same section's named heights:

- **`average`** (default): **Average Roof Height**, the guide's own formula
  `(Min. Eaves Height + Max. Ridge Height) / 2`.
- **`eave`**: **Min. Eaves Height**, the lowest point of any roof surface, the
  most conservative option.
- **`ridge`**: **Max. Ridge Height**, the highest point anywhere in the shell,
  the tallest option.
- **`measured`**: the building's own `bldg:measuredHeight` attribute, added
  to the same base. CityGML 2.0 defines it as the difference between the
  highest and the lowest point of the building, so it is the stored
  counterpart of `ridge`, typically filled in by the data provider (cadastral
  LoD2/LoD3 data usually has it). Use it when the LOD1 block has to match the
  official height rather than CitySmith's reading of the roof. Metres and
  feet are recognised in their common `uom` spellings (`m`, `urn:adv:uom:m`,
  EPSG unit codes, ...). A feature without a usable value, or with a unit
  CitySmith doesn't know, falls back to `average` and is listed by id. A
  `BuildingPart` only uses its own value, never its parent's, since the
  parent's height describes the tallest part. Values that differ from the
  geometry's own height by more than 1 m (or 10 %, whichever is larger) are
  still used, but listed, since that usually means a different height
  reference or an outdated attribute.

The first three are plain min/max over the shell's points, exactly as the guide
defines them, no clustering or weighting on top. See
[LOD1 (extruded block)](DESIGN.md#lod1-extruded-block) in the design doc
for the full section reference.

If a building's ground surface comes in several polygons, adjoining pieces are
merged into one outline and still give a single prism. Pieces that genuinely
don't adjoin get one prism each inside a `gml:CompositeSolid`: these are
buildings spanning a passage or archway at ground level, so only the footprint
is split while the volume above is continuous, and each piece takes its own
roof height. Pieces too small to be massing (pillars carrying the building
over the passage) are dropped rather than extruded into thin full-height
spikes, but never the last one, so no building is left without geometry. The
counts are always reported. See
[LOD1 (extruded block)](DESIGN.md#lod1-extruded-block) for the reasoning
and the measured alternatives that were rejected.

LOD1 is otherwise one box per volume. If a `Building` in your
source data actually represents several real structures at substantially
different heights merged into a single feature *sharing one connected
footprint* (a common artifact of
ALKIS-footprint-driven or address-driven exports, where several real
buildings share one cadastral footprint or address and get exported as one
`Building`), none of the four height choices is a correct answer: the
guide's height model assumes one coherent roof, not a merger of unrelated
structures. That is a source-data modelling issue, not a CitySmith defect,
worth checking the export's metadata (in ours, the source description pointed
to this) before assuming the tool is wrong. Splitting such buildings into
separate `BuildingPart`s upstream is the correct fix. CitySmith does not yet
detect or flag this case automatically; it's a known limitation, tracked on
the [Roadmap](DESIGN.md#roadmap).

## LOD0: the footprint

The ground surface's ring(s) (from either an LOD3 or LOD2 source), flattened
to the base height and re-emitted as a `bldg:lod0FootPrint`. No height
reasoning beyond that base height is needed, LOD0 has no vertical extent.

## Semantic enrichment

`semantics` needs an LOD3 source (it targets `BuildingInstallation`s the way
LOD3 CityGRID/UVM exports model them) and, without touching any geometry:

- gives every `Building`, `BuildingPart`, `BuildingInstallation`, boundary
  surface, `Window` and `Door` a readable, reproducible `gml:id` if it's
  missing one, anchored to the building's own id (e.g. `CS1_wall_0001`,
  `CS1_window_0007`),
- classifies each `BuildingInstallation` as a balcony or a chimney,
- adds the matching `bldg:function` code (`1000` balcony, `1030` chimney) and
  a `type` attribute,
- aggregates each installation's own geometry into a `bldg:lod3Geometry`.

A real `BuildingInstallation` (a chimney, from the test fixtures) before and
after, geometry trimmed to the boundary structure for readability:

```xml
<!-- before -->
<bldg:BuildingInstallation>
  <bldg:boundedBy>
    <bldg:RoofSurface>
      <bldg:lod3MultiSurface>...</bldg:lod3MultiSurface>
    </bldg:RoofSurface>
  </bldg:boundedBy>
  <bldg:boundedBy>
    <bldg:WallSurface>
      <bldg:lod3MultiSurface>...</bldg:lod3MultiSurface>
    </bldg:WallSurface>
  </bldg:boundedBy>
</bldg:BuildingInstallation>
```

```xml
<!-- after (tests/semantics/CS1_lod3_enhanced.gml) -->
<bldg:BuildingInstallation gml:id="CS1_installation_0001">
  <gen:stringAttribute name="type"><gen:value>chimney</gen:value></gen:stringAttribute>
  <bldg:function>1030</bldg:function>
  <bldg:lod3Geometry>
    <gml:MultiSurface>
      <gml:surfaceMember xlink:href="#UUID_64f80573-7e17-416c-89bc-a3a6f0fe8394"/>
      <gml:surfaceMember xlink:href="#UUID_b63e3821-8b80-46d8-9051-d67873d3b250"/>
      ...
    </gml:MultiSurface>
  </bldg:lod3Geometry>
  <bldg:boundedBy>
    <bldg:RoofSurface gml:id="CS1_roof_0001">
      <bldg:lod3MultiSurface>...</bldg:lod3MultiSurface>
    </bldg:RoofSurface>
  </bldg:boundedBy>
  <bldg:boundedBy>
    <bldg:WallSurface gml:id="CS1_wall_0001">
      <bldg:lod3MultiSurface>...</bldg:lod3MultiSurface>
    </bldg:WallSurface>
  </bldg:boundedBy>
</bldg:BuildingInstallation>
```

The order is the one the CityGML 2.0 schema prescribes (`function`, then
`lod3Geometry`, then the boundary surfaces). `lod3Geometry` points at the
installation's existing polygons by their own ids (here the source export's
`UUID_` polygon ids, which `semantics` leaves as they are), so no geometry is
copied.

### How an installation is classified

`classify_installation` applies these checks in order. The first one that
gives an answer decides.

1. **Floor test.** An `OuterFloorSurface` among the installation's boundary
   surfaces makes it a balcony, at any height.
2. **Eave test.** Otherwise the installation's mid-height (halfway between
   its lowest and highest vertex) is compared with the eave of its own
   `Building` or `BuildingPart`. The eave is the lowest point of that
   feature's roof surfaces; roof surfaces that belong to installations are
   ignored, so a chimney cap never defines the eave. Below the eave means
   balcony, at or above it means chimney candidate.
3. **Shape test.** If no eave is known, a box of `RoofSurface` and
   `WallSurface` is a chimney candidate.
4. **Size test.** A chimney candidate becomes a chimney only if its
   footprint is at most `CHIMNEY_MAX_SPAN` (3 m) across, measured as the
   largest horizontal distance between two of its vertices.
5. **Roof window test.** A chimney candidate whose bounding box (grown by
   0.3 m) holds the centre of one of the building's roof windows (a
   `Window` on a `RoofSurface`) is the frame of that window, not a chimney.
6. Anything else stays unknown. Candidates rejected by the size test or the
   roof window test are listed by id in the report (`too_large_for_chimney`,
   `on_roof_window`).

![How balconies and chimneys are told apart](images/capability_semantics_method.png)

### Measured on real data

On the Belgrade LOD3 delivery (505 buildings, 2,937 installations):

| Decided by | Result | Count |
|---|---|---|
| Floor test | balcony | 647 |
| Eave test | balcony | 33 |
| Eave, size and roof window tests | chimney | 1,618 |
| Size test | unknown, listed | 461 |
| Roof window test | unknown, listed | 178 |
| Shape test | chimney | 0 |

The 3 m limit was set from random samples of chimney candidates, shown as
3D views and labelled by eye. Between 2.5 m and 3 m across, 7 of 10 were
chimneys (long multi-flue stacks among them). Between 3 m and 4.5 m, 1 of 10
was; the rest were cornices, parapet strips, roof edges and dormers. These
are small samples checked by eye, not a labelled reference, so they show how
the rule behaves, not a measured accuracy.

The roof window test came from the same kind of review. None of the
installations in this file contains a `Window` of its own, but 178 chimney
candidates sit exactly on one of the building's roof windows. In 10 random
samples most of them were flat frames lying on the window (median 1.3 m
across, 0.76 m high), not chimneys.

### Known limits

- **Balconies come from the floor test.** The eave test adds only 33 of the
  680 balconies. As a cross-check, on the 647 floor-tagged balconies the eave
  test alone agrees in 480 cases (74%). Where it disagrees, a low annex roof
  pulls the building's lowest roof point down, so balconies of the main
  block sit above that "eave". Files without `OuterFloorSurface` therefore
  get weaker balcony results.
- **Two classes only.** Dormers, roof windows, canopies, stairs and roof
  terraces are not separate classes. A dormer or roof window smaller than
  3 m is still called a chimney, and a canopy or awning below the eave is
  called a balcony.
- **Size test uses one fixed limit**, chosen on one city's data. Other data
  sources may need a different value, and some real chimneys wider than
  3 m end up unknown.
- **Roof window test needs modelled roof windows.** It only works when roof
  windows are `Window` openings on a `RoofSurface`. A real chimney standing
  right on top of such a window's centre would also be left unknown.
- **Source modelling errors pass through.** For example a chimney modelled
  down to the ground still counts as a chimney if its mid-height is above
  the eave.
- **Only `BuildingInstallation` is classified.** Chimneys modelled as
  `gen:GenericCityObject` or as part of the roof surface are not touched.

See [Semantic enrichment](DESIGN.md#semantic-enrichment) in the design doc
for why the rule is built this way.

## Watertightness: measured reality, not assumption

A closed LOD2 solid is only possible when the source LOD3 is itself a clean
closed shell. Real photogrammetric LOD3 usually is not: surfaces meet at
T-junctions and roof overhangs lack soffits, so the "solid" is a surface soup.
CitySmith does not silently pretend otherwise. It fills the window and door holes
(which genuinely improves closedness) and then **reports** the watertightness of
every building rather than guaranteeing it. If you need a guaranteed-closed
solid, LOD1 (extruded from the footprint) is watertight by construction; a
guaranteed-closed LOD2 would need geometric healing, which is out of scope for
this tool (see Validation below).

## Validation: XML schema check

`citysmith validate` first checks the file against the official CityGML 2.0
XML schemas: which elements may appear where, in which order, with which
content. This catches files that other software may reject or read only
partly, even when the geometry is fine. It is built in and works offline:
the official schemas (CityGML 2.0, GML 3.1.1, xLink, xAL) ship with CitySmith
unmodified, see [their notice](https://github.com/banecronotse/CitySmith/blob/main/src/citysmith/data/schemas/NOTICE.md). No Java
is needed for this part; `--schema-only` stops here.

Errors are listed once per position, with line and column. Content from
extensions (ADEs) needs its own schema: local ones named in the file's
`xsi:schemaLocation` are picked up automatically, others can be given with
`--schema-file ade.xsd`; namespaces without a schema are listed rather than
fetched from the internet. Only CityGML 2.0 is checked; for 1.0 and 3.0 use
[citygml-tools](https://github.com/citygml4j/citygml-tools)' `validate`,
whose approach this follows.

Every file CitySmith writes is checked this way in its test suite. Files
written by CitySmith before this check existed could contain elements in a
non-schema order (new LODs after the boundary surfaces, `lod3Geometry` after
an installation's boundary surfaces); running them through any CitySmith
command again puts them in order.

## Validation: bridging to CityDoctor2

CitySmith's own `quality_buckets` report is a fast, dependency-free closedness
check. For a deeper, independently developed validation, `citysmith validate`
shells out to [CityDoctor2](https://transfer.hft-stuttgart.de/gitlab/citydoctor/citydoctor2),
a Java validator from HFT Stuttgart with a much larger OGC-QIE-aligned check
taxonomy: ring, polygon and shell-level geometry (self-intersection,
non-planarity, ring orientation, non-manifold edges/vertices, connected
components) plus a few semantic checks.

CityDoctor2 is not bundled (it is a large Java application with its own runtime).
Download a prebuilt release from
[citydoctorreleases](https://transfer.hft-stuttgart.de/gitlab/citydoctor/citydoctorreleases)
(`CityDoctorValidation-<version>-<os>.zip`), unzip it anywhere, and either pass
its path with `--citydoctor-home` or set `CITYSMITH_CITYDOCTOR_HOME`. No format
conversion is needed; CityGML goes in directly and an XML report comes out,
which CitySmith parses. Java 17+ is required unless you use a release that
bundles its own runtime (the official Windows/macOS/Linux zips do).

Add `--pdf out.pdf` to also render a full human-readable PDF report (CityDoctor2's
own `-pdfreport`, an Apache-FOP-generated walkthrough of every check and error,
one section per building) alongside the XML report `validate` always produces:

```bash
citysmith validate city_lod3.gml --pdf city_report.pdf
```

Note: CityDoctor2's own `-out` option does not currently repair geometry
automatically (verified, not just documented). It re-serializes the file with
per-feature error annotations instead. Treat `validate` as validate-and-report,
not auto-heal.
